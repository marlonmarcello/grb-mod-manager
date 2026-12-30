#nullable enable
using System;
using System.Collections.Generic;
using System.IO;
using System.Security.Cryptography;
using System.Text;

// Cache one complete source at a time. The cache is only used during inspection.
// Repacking always rechecks the supplied bytes and reads the real game records.
internal sealed class GameIndex
{
    readonly string? cache;
    readonly Action? initialize;
    readonly Lazy<Dictionary<ulong,uint>> resources, teammate, buyer;
    readonly Lazy<Dictionary<ulong,string>> equipment, patch;
    readonly Lazy<Dictionary<(uint,string),(ulong Id,byte[] Data)>> animations;
    public readonly string BaseArchive;
    public GameIndex(string resourcePath, string originals, string? cache = null, Action? initialize = null)
    {
        this.cache = cache;
        this.initialize = initialize;
        string Source(string file)
        {
            var backup = Path.Combine(originals, file);
            return File.Exists(backup) ? backup : Path.Combine(Path.GetDirectoryName(resourcePath)!, file);
        }
        BaseArchive = Source("DataPC.forge");
        resources = new(() => Load("resources", resourcePath, () => ResourceIndex.Resources(resourcePath)));
        var main = Source("DataPC_patch_01.forge");
        equipment = new(() => ResourceIndex.EquipmentNames(BaseArchive, false));
        patch = new(() => ResourceIndex.EquipmentNames(main, true));
        animations = new(() => {
            var bytes = ResourceIndex.ReadContainer(main,ResourceIndex.Animations);
            PrepareToolkit();
            return AnvilProbe.AnimationIndex(bytes);
        });
        teammate = Table("teammate", main, ResourceIndex.Teammate);
        buyer = Table("base", BaseArchive, ResourceIndex.Buyer);
    }

    public bool EquipmentInPatch(ulong id, string name)
    {
        if (!equipment.Value.TryGetValue(id, out var original) || original != name)
            throw new InvalidDataException($"No matching base resource for {name} (0x{id:X}).");
        if (!patch.Value.TryGetValue(id,out var replacement)) return false;
        if (replacement != name) throw new InvalidDataException($"Incompatible patch target for {name}.");
        return true;
    }

    public ulong AnimationTarget(uint type, string name, byte[] data)
    {
        if (!animations.Value.TryGetValue((type,name), out var record))
            throw new InvalidDataException($"No unique animation target for {name} in the supported game files.");
        var original = record.Data;
        if (type == Gear.SplashFX)
        {
            if (BitConverter.ToUInt64(data,1) != record.Id || !original.AsSpan(0,13).SequenceEqual(data.AsSpan(0,13)))
                throw new InvalidDataException("SplashFX ID does not match the game record for " + name);
            if (data.Length < 21) throw new InvalidDataException("Truncated SplashFX record in " + name);
            return record.Id;
        }

        // These raw records carry a counted table of 12-byte descriptors, not an ID.
        // Require the original channel layout. The two variable lengths may change.
        int count = BitConverter.ToInt32(data,4);
        if (count < 3 || count > 1024 || original.Length <= 8+12*count || data.Length <= 8+12*count ||
            !original.AsSpan(0,28).SequenceEqual(data.AsSpan(0,28)) ||
            !original.AsSpan(32,8).SequenceEqual(data.AsSpan(32,8)) ||
            !original.AsSpan(44,12*(count-3)).SequenceEqual(data.AsSpan(44,12*(count-3))))
            throw new InvalidDataException("Animation layout differs from the game record for " + name);
        long minimum = 8 + count*12;
        for (int i=0; i<count; i++) minimum += BitConverter.ToUInt32(data,16+12*i);
        if (minimum > data.Length) throw new InvalidDataException("Truncated animation in " + name);
        return record.Id;
    }

    public bool IsResource(ulong id) => resources.Value.ContainsKey(id);
    public void PrepareToolkit() => initialize?.Invoke();

    Lazy<Dictionary<ulong,uint>> Table(string key, string path, ulong target) => new(() =>
        Load(key, path, () =>
        {
            var data = ResourceIndex.ReadContainer(path, target);
            PrepareToolkit();
            return AnvilProbe.RecordTypes(data);
        }));

    public int CountAdditions(IEnumerable<ulong> tables)
    {
        int added = 0;
        foreach (var id in tables)
        {
            if (teammate.Value.TryGetValue(id, out var type))
            {
                if (type != Gear.BuildTable) throw new InvalidDataException($"Wrong type for 0x{id:X}.");
                continue;
            }
            if (!buyer.Value.TryGetValue(id, out type) || type != Gear.BuildTable)
                throw new InvalidDataException($"No verified game BuildTable for 0x{id:X}.");
            added++;
        }
        return added;
    }

    static string Stamp(string path)
    {
        var info = new FileInfo(path);
        return $"v1|{info.FullName}|{info.Length}|{info.LastWriteTimeUtc.Ticks}";
    }

    Dictionary<ulong,uint> Load(string key, string source, Func<Dictionary<ulong,uint>> read)
    {
        if (cache == null) return read();
        string file = Path.Combine(cache, key + ".idx");
        string stamp = Stamp(source);
        try
        {
            var info = new FileInfo(file);
            if (info.Exists && info.Length is > 32 and <= 8*1024*1024)
            {
                byte[] bytes = File.ReadAllBytes(file);
                if (bytes.Length > 32 && SHA256.HashData(bytes.AsSpan(32)).AsSpan().SequenceEqual(bytes.AsSpan(0,32)))
                {
                    using var stream = new MemoryStream(bytes, writable:false);
                    stream.Position = 32;
                    using var reader = new BinaryReader(stream);
                    if (reader.ReadString() == stamp && (stream.Length-stream.Position) % 12 == 0)
                    {
                        var map = new Dictionary<ulong,uint>((int)(stream.Length-stream.Position)/12);
                        while (stream.Position < stream.Length) map.Add(reader.ReadUInt64(),reader.ReadUInt32());
                        return map;
                    }
                }
            }
        }
        catch (Exception ex) when (ex is IOException or FormatException or ArgumentException or UnauthorizedAccessException)
        { /* Discard an unreadable cache. */ }

        var result = read();
        if (stamp != Stamp(source)) throw new IOException("The game changed during inspection. Refresh the library.");
        var temp = file + "." + Guid.NewGuid().ToString("N") + ".tmp";
        try
        {
            Directory.CreateDirectory(cache);
            using var data = new MemoryStream();
            using var writer = new BinaryWriter(data, Encoding.UTF8, leaveOpen:true);
            data.Position = 32;
            writer.Write(stamp);
            foreach (var (id,type) in result) { writer.Write(id); writer.Write(type); }
            var bytes = data.ToArray();
            SHA256.HashData(bytes.AsSpan(32)).CopyTo(bytes,0);
            File.WriteAllBytes(temp,bytes);
            File.Move(temp,file,true);
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
        { /* Cache persistence is optional. */ }
        finally
        {
            try { File.Delete(temp); } catch (Exception e) when (e is IOException or UnauthorizedAccessException) {}
        }
        return result;
    }
}
