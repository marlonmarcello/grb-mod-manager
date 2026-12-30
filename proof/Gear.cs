
#nullable enable
using System;
using System.Collections.Generic;
using System.IO;
using System.IO.Compression;
using System.Linq;
using System.Security.Cryptography;
using System.Text.Json;
using System.Text.RegularExpressions;

// Inspection and building share these rules. Only checked, numbered names reach ATK.
internal sealed class Gear
{
    public const string Resources = "DataPC_Resources_patch_01.forge";
    public const uint Animation = 0x0FA3067F, SplashFX = 0x755ACE14;
    public readonly Dictionary<ulong, byte[]> MainAssets = new();
    public readonly Dictionary<ulong, (string Name, uint Type, byte[] Data)> Animations = new();
    public bool EditsPatch => Tables.Count != 0 || MainAssets.Count != 0 || Animations.Count != 0;
    public const uint BuildTable = 0x22ECBE63;
    public readonly Dictionary<ulong, uint> Checksums = new();
    public readonly Dictionary<ulong, byte[]> Tables = new();
    public readonly Dictionary<ulong, (string Name, ZipArchiveEntry Entry)> Assets = new();
    public readonly Dictionary<ulong, List<ulong>> Children = new();
    public readonly Dictionary<ulong, string> Owners = new();
    readonly Dictionary<ulong, string> targets = new();
    public readonly GameIndex Index;
    public int AddedTables { get; set; }
    public long Bytes { get; private set; }
    static readonly Regex Number = new(@"^\d+_-_");
    readonly Dictionary<ulong,ZipArchiveEntry> entries = new();
    readonly Dictionary<string,ZipArchiveEntry> byName = new(StringComparer.OrdinalIgnoreCase);

    public Gear(GameIndex index) => Index = index;

    internal sealed class Variation : Exception
    {
        public readonly string[] Paths;
        public Variation(ZipArchiveEntry first, ZipArchiveEntry second)
            : base($"Possible mod variations in {first.FullName} and {second.FullName}. Choose one version and import a ZIP with only that version.")
        {
            Paths = new[] {first.FullName,second.FullName};
        }
    }

    public static void Inspect(string path, GameIndex index)
    {
        using var zip = ZipFile.OpenRead(path);
        var gear = new Gear(index);
        try
        {
            gear.Add(zip, Path.GetFileName(path));
            int additions = index.CountAdditions(gear.Tables.Keys);
            if (gear.Children.Values.Any(p=>p.Count>1))
            {
                index.PrepareToolkit();
                AnvilProbe.VerifySharedRecords(gear, id => ReadEntry(gear.Assets[id].Entry));
            }
            Console.WriteLine(JsonSerializer.Serialize(new
            {
                targets = gear.targets.ToDictionary(p => p.Key.ToString("X"), p => p.Value),
                nested = gear.Children.Keys.Select(id => id.ToString("X")),
                names = gear.byName.Keys, tables = gear.Tables.Count, assets = gear.Assets.Count, bytes = gear.Bytes,
                mainAssets = gear.MainAssets.Count, animationRecords = gear.Animations.Count,
                addedTables = additions
            }));
        }
        catch (Variation ex)
        {
            Console.WriteLine(JsonSerializer.Serialize(new { variations = ex.Paths }));
        }
    }

    static byte[] ReadEntry(ZipArchiveEntry entry)
    {
        using var stream = entry.Open();
        var bytes = new byte[checked((int)entry.Length)];
        stream.ReadExactly(bytes);
        if (stream.ReadByte() != -1) throw new InvalidDataException("Invalid ZIP entry size.");
        return bytes;
    }

    static byte[] CheckedEntry(ZipArchiveEntry entry)
    {
        if (entry.Length > 4 * 1024 * 1024) throw new InvalidDataException("Oversized record in " + entry.Name);
        var data = ReadEntry(entry);
        if (System.IO.Hashing.Crc32.HashToUInt32(data) != entry.Crc32)
            throw new InvalidDataException("Corrupt file in ZIP: " + entry.Name);
        return data;
    }

    static byte[] Digest(ZipArchiveEntry entry)
    {
        using var stream = entry.Open();
        using var hash = IncrementalHash.CreateHash(HashAlgorithmName.SHA256);
        byte[] chunk = new byte[65536];
        for (long remaining=entry.Length; remaining>0;)
        {
            int size = (int)Math.Min(remaining,chunk.Length);
            stream.ReadExactly(chunk,0,size);
            hash.AppendData(chunk,0,size);
            remaining -= size;
        }
        if (stream.ReadByte() != -1) throw new InvalidDataException("Invalid ZIP entry size.");
        return hash.GetHashAndReset();
    }

    // Repeated identical files in the same ZIP can be shared by multiple options.
    // A direct collision across different ZIPs always stays a profile-level conflict.
    bool Claim(ulong id, string name, string owner, ZipArchiveEntry entry, string? key = null)
    {
        if (id == 0 || id == 0x91) throw new InvalidDataException("Invalid resource ID.");
        if (entries.TryGetValue(id,out var prior))
        {
            if (prior.Archive != entry.Archive)
                throw new InvalidDataException($"Conflicting target 0x{id:X} in {name}.");
            if (key != null && !Children.ContainsKey(id) &&
                prior.Length == entry.Length && prior.Crc32 == entry.Crc32 &&
                Digest(prior).AsSpan().SequenceEqual(Digest(entry))) return false;
            throw new Variation(prior, entry);
        }
        if (key != null)
        {
            if (byName.TryGetValue(key, out var other))
            {
                if (other.Archive == entry.Archive) throw new Variation(other,entry);
                throw new InvalidDataException("Conflicting resource name: " + name);
            }
            byName.Add(key,entry);
        }
        targets.Add(id,name);
        Owners.Add(id,owner);
        entries.Add(id,entry);
        return true;
    }

    ulong ReadAsset(byte[] header, BinaryReader reader, ZipArchiveEntry entry, string name, string owner)
    {
        // Supported GRB containers start with one uncompressed block of 14-byte index records.
        if (BitConverter.ToUInt16(header,8) != 3 || header[10] != 3 ||
            BitConverter.ToUInt16(header,11) != 0x8000 || reader.ReadUInt16() != 0x8000 || reader.ReadUInt32() != 1)
            throw new InvalidDataException("Unknown resource header.");
        int length = reader.ReadInt32();
        if (length != reader.ReadInt32() || length < 16 || length > 32768 || entry.Length <= length + 31)
            throw new InvalidDataException("Unsupported resource index.");
        reader.ReadUInt32();
        int count = reader.ReadUInt16();
        if (length != 2 + 14 * count) throw new InvalidDataException("Invalid resource index size.");
        ulong root = 0;
        var seen = new HashSet<ulong>();
        for (int i = 0; i < count; i++)
        {
            ulong id = reader.ReadUInt64();
            if (!seen.Add(id)) throw new InvalidDataException("Repeated ID inside " + name);
            if (i == 0)
            {
                root = id;
                if (!Claim(id, name, owner, entry, "asset/" + name)) return 0;
                Assets.Add(id, (name, entry));
            }
            else
            {
                // The same nested material can occur in several meshes. The build must
                // compare decoded bytes for every occurrence before accepting a shared ID.
                if (!Children.TryGetValue(id, out var parents))
                {
                    Claim(id, name, owner, entry);
                    Children.Add(id, parents = new List<ulong>());
                }
                parents.Add(root);
            }
            reader.ReadUInt32();
            reader.ReadUInt16();
        }
        return root;
    }

    void RouteEquipment(ulong id, string name)
    {
        bool main = Index.EquipmentInPatch(id,name);
        Index.PrepareToolkit();
        var data = CheckedEntry(Assets[id].Entry);
        // Bound both the compressed and expanded sizes before asking the toolkit to decode the payload.
        if (data.Length < 78 || BitConverter.ToUInt16(data,31) != 1 ||
            BitConverter.ToUInt64(data,47) != 0x1004FA9957FBAA33UL || data[57] != 3)
            throw new InvalidDataException("Expected a single equipment record in " + name);
        int blocks = BitConverter.ToInt32(data,62);
        if (blocks < 1 || blocks > 128 || data.Length < 66 + 12*blocks)
            throw new InvalidDataException("Invalid equipment data in " + name);
        int total = 66 + 12*blocks;
        for (int i=0; i<blocks; i++)
        {
            int raw = BitConverter.ToInt32(data,66+8*i), packed = BitConverter.ToInt32(data,70+8*i);
            if (raw < 1 || raw > 32768 || packed < 1 || packed > raw)
                throw new InvalidDataException("Invalid equipment block in " + name);
            total += packed;
        }
        // The verified files include an ATK metadata trailer after the two data blocks.
        if (data.Length - total != 179 || BitConverter.ToUInt32(data,total) != 0x65000)
            throw new InvalidDataException("Unsupported equipment metadata in " + name);
        AnvilProbe.VerifyEquipment(data,id,name);
        if (!main) return;
        Assets.Remove(id);
        MainAssets.Add(id,data);
    }

    public void Add(ZipArchive zip, string owner)
    {
        if (zip.Entries.Count > 1024) throw new InvalidDataException("Too many ZIP entries.");
        var assets = new List<(ulong Id, string Name)>();
        var tables = new List<byte[]>();
        int animationCount = Animations.Count;
        foreach (var entry in zip.Entries)
        {
            string[] parts = entry.FullName.Replace('\\', '/').Split('/');
            string file = parts[^1];
            if (file == "" || Regex.IsMatch(file, @"\.(txt|md|png|jpe?g|webp|pdf)$", RegexOptions.IgnoreCase))
                continue;
            if (parts.Length > 12 || parts.Any(x => x == "" || x == ".." || x == ".") ||
                ((entry.ExternalAttributes >> 16) & 0xf000) == 0xa000 || entry.Length < 14 || entry.Length > 1536L * 1024 * 1024)
                throw new InvalidDataException("Unsafe path or unsupported file size in " + file + ".");
            string name = Number.Replace(Path.GetFileNameWithoutExtension(file), "");
            if (!Regex.IsMatch(name, @"^[a-zA-Z0-9_][a-zA-Z0-9 _().+-]{0,123}\z"))
                throw new InvalidDataException("Unsafe asset name: " + name);
            Bytes += entry.Length;
            if (Bytes > 4L * 1024 * 1024 * 1024) throw new InvalidDataException("Selection exceeds 4 GiB unpacked.");
            using var stream = entry.Open();
            using var reader = new BinaryReader(stream);
            // Raw animation records have no embedded ID. Require both a signature and a unique typed name.
            var header = reader.ReadBytes(13);
            if (header.Length != 13) throw new InvalidDataException("Truncated mod file.");
            if (header[0] == 0 && BitConverter.ToUInt32(header,9) == BuildTable)
            {
                if (entry.Length > 4 * 1024 * 1024) throw new InvalidDataException("Oversized BuildTable.");
                byte[] data = new byte[(int)entry.Length];
                header.CopyTo(data,0);
                stream.ReadExactly(data,header.Length,data.Length-header.Length);
                if (stream.ReadByte() != -1) throw new InvalidDataException("Invalid BuildTable length.");
                var id = BitConverter.ToUInt64(data, 1);
                if (!Claim(id, name, owner, entry, "table/" + name)) continue;
                Tables.Add(id, data);
                Checksums.Add(id, entry.Crc32);
                tables.Add(data);
            }
            else if (BitConverter.ToUInt64(header,0) == 0x1004FA9957FBAA33UL)
            {
                ulong root = ReadAsset(header, reader, entry, name, owner);
                if (root != 0) assets.Add((root, name));
            }
            else if ((file.EndsWith(".Animation", StringComparison.OrdinalIgnoreCase) && BitConverter.ToUInt32(header) == 0x201) ||
                     (header[0] == 0 && BitConverter.ToUInt32(header,9) == SplashFX))
            {
                uint type = header[0] == 0 ? SplashFX : Animation;
                Index.PrepareToolkit();
                byte[] data = CheckedEntry(entry);
                ulong id = Index.AnimationTarget(type,name,data);
                if (!Claim(id,name,owner,entry,$"record-{type}/" + name)) continue;
                Animations.Add(id,(name,type,data));
            }
            else throw new InvalidDataException("Unsupported file format or signature in " + file + ".");
        }
        if (assets.Count == 0 && animationCount == Animations.Count)
            throw new InvalidDataException(tables.Count > 0 ? "This ZIP contains BuildTables without the matching resource data." :
                "No supported mod files were found in this ZIP.");

        // Only a reference in this very ZIP or a match in the game's directory
        // can establish a destination. Folder labels never grant permission.
        var referenced = new HashSet<ulong>();
        foreach (var data in tables)
        {
            bool matched = false;
            foreach (var (id, _) in assets)
                if (data.AsSpan(13).IndexOf(BitConverter.GetBytes(id)) >= 0)
                {
                    referenced.Add(id);
                    matched = true;
                }
            if (!matched) throw new InvalidDataException("Cannot associate BuildTable with its assets.");
        }
        foreach (var (id, name) in assets)
            if (!referenced.Contains(id) && !Index.IsResource(id))
                RouteEquipment(id,name);
    }
}
