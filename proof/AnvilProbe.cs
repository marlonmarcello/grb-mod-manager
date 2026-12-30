#nullable enable
using System;
using System.Collections.Generic;
using System.IO;
using System.IO.Compression;
using System.Linq;
using System.Security.Cryptography;

internal static class AnvilProbe
{
    const ulong ContainerId = 0x104634F921;
    const ulong TeamId = ResourceIndex.Teammate;
    const uint GroupType = 0x3D4369E8;
    const string Patch = "DataPC_patch_01.forge";
    const string Base = "DataPC.forge";

    public static Dictionary<ulong,uint> RecordTypes(byte[] data)
    {
        var entries = Toolkit.Records(data);
        return entries.ToDictionary(pair=>pair.Key, pair =>
        {
            byte[] bytes = pair.Value.Data;
            return bytes.Length >= 13 && bytes[0] == 0 && BitConverter.ToUInt64(bytes,1) == pair.Key
                ? BitConverter.ToUInt32(bytes,9) : 0U;
        });
    }

    public static Dictionary<(uint,string),(ulong Id,byte[] Data)> AnimationIndex(byte[] data)
    {
        var files = Toolkit.Records(data);
        if (files.Count != 10588) throw new InvalidDataException("Unexpected animation record count.");
        return files.Where(p => p.Value.Type is Gear.Animation or Gear.SplashFX)
            .GroupBy(p => (p.Value.Type,p.Value.Name))
            .Where(group => group.Count() == 1)
            .Select(group => group.Single())
            .ToDictionary(p => (p.Value.Type,p.Value.Name), p => (p.Key,p.Value.Data));
    }

    public static void VerifyEquipment(byte[] data, ulong id, string name)
    {
        var files = Toolkit.Records(data);
        if (files.Count != 1 || !files.TryGetValue(id,out var entry) ||
            entry.Name != name || entry.Type != ResourceIndex.Equipment ||
            entry.Data.Length < 13 || entry.Data[0] != 0 || BitConverter.ToUInt64(entry.Data,1) != id ||
            BitConverter.ToUInt32(entry.Data,9) != ResourceIndex.Equipment)
            throw new InvalidDataException($"Incompatible equipment record in {name}.");
    }

    public static object Verify(string originals, string candidate, ZipArchive? mod, Gear gear)
    {
        var baseInfo = mod == null ? null : CompareBase(Path.Combine(originals, Base), Path.Combine(candidate, Base));
        var changed = new Dictionary<ulong, Dictionary<ulong,byte[]>>();
        int count = 0, patchEntries = 0, prefetchChecked = 0;
        if (mod != null || gear.EditsPatch)
        {
            Console.WriteLine("Extracting the original patch via AnvilToolkit...");
            var source = Path.Combine(originals, Patch);
            var initial = Index(source, "unpacked", extract: true);
            var folder = Path.Combine("unpacked", Patch);
            if (mod != null)
                count = EditContainer(source, folder, initial, changed, ContainerId, "*DBContainerEntry_0X104634F921.data", mod, gear);
            if (gear.Tables.Count != 0)
                EditContainer(source, folder, initial, changed, TeamId, "*_-_TEAMMATE_Template.data", null, gear);

            if (gear.Animations.Count > 0)
                EditAnimations(source,folder,initial,changed,gear);
            foreach (var (id,bytes) in gear.MainAssets)
            {
                var entry = initial[id];
                var file = Directory.EnumerateFiles(folder, "*_-_" + entry.Name + ".data").Single();
                using var input = File.OpenRead(source);
                EqualBytes(Payload(input,entry),File.ReadAllBytes(file),"original equipment");
                File.WriteAllBytes(file,bytes);
            }

            var rebuilt = Path.Combine(candidate, Patch);
            Console.WriteLine("Repacking the patch and checking every archive entry...");
            Toolkit.PackForge(Path.GetFullPath(folder), rebuilt);
            var final = Index(rebuilt, "reopened");
            patchEntries = initial.Count;
            prefetchChecked = VerifyPatch(source, initial, rebuilt, final, changed, gear.MainAssets);
        }
        int resourceEntries = gear.Assets.Count == 0 ? 0 : BuildResources(originals, candidate, gear);
        return new
        {
            baseComparison = baseInfo, patchEntries,
            otherPatchPayloadsByteIdentical = patchEntries == 0 ? 0 : patchEntries - changed.Count - gear.MainAssets.Count - 1,
            equivalentPrefetchObjects = prefetchChecked,
            cleanRoundTripVerified = true, suppliedRecords = mod == null ? 0 : 235,
            differentRecords = count, alreadyMatched = mod == null ? 0 : 235-count,
            recordsVerifiedAfterReopening = changed.GetValueOrDefault(ContainerId)?.Count ?? 0,
            mainAssets = gear.MainAssets.Count, animationRecords = gear.Animations.Count,
            animationContainerRecords = changed.GetValueOrDefault(ResourceIndex.Animations)?.Count ?? 0,
            teammateRecords = changed.GetValueOrDefault(TeamId)?.Count ?? 0,
            addedTables = gear.AddedTables, buildTables = gear.Tables.Count, assets = gear.Assets.Count, resourceEntries
        };
    }

    static void EditAnimations(string source, string folder, Dictionary<ulong,ForgeEntry> initial,
        Dictionary<ulong,Dictionary<ulong,byte[]>> changed, Gear gear)
    {
        const ulong id = ResourceIndex.Animations;
        var file = Directory.EnumerateFiles(folder,"*_-_" + initial[id].Name + ".data").Single();
        var original = File.ReadAllBytes(file);
        using (var copy = File.OpenRead(source))
            EqualBytes(Payload(copy,initial[id]),original,"extracted animation container");
        var dir = Directory.CreateDirectory(Path.Combine("records",id.ToString("X"))).FullName;
        var records = UnpackContainer(original,dir);
        VerifyContainer(records,PackContainer(original,dir));
        foreach (var (target,(name,type,data)) in gear.Animations)
        {
            var path = Directory.EnumerateFiles(dir,$"*_-_{name}.{type}").Single();
            var old = records[target];
            EqualBytes(old,File.ReadAllBytes(path),name);
            int length = type == Gear.Animation ? 4 : 13;
            if (!old.AsSpan(0,length).SequenceEqual(data.AsSpan(0,length)))
                throw new InvalidDataException("Incompatible animation record in " + name);
            File.WriteAllBytes(path,data);
            records[target] = data;
        }
        var packed = PackContainer(original,dir);
        VerifyContainer(records,packed);
        File.WriteAllBytes(file,packed);
        changed.Add(id,records);
    }

    static int EditContainer(string source, string folder, Dictionary<ulong,ForgeEntry> initial,
        Dictionary<ulong,Dictionary<ulong,byte[]>> changed, ulong id, string pattern, ZipArchive? mod, Gear gear)
    {
        string file = Directory.EnumerateFiles(folder, pattern).Single();
        byte[] original = File.ReadAllBytes(file);
        using (var copy = File.OpenRead(source))
            EqualBytes(Payload(copy,initial[id]),original,"extracted container");
        var recordsFolder = Directory.CreateDirectory(Path.Combine("records",id.ToString("X"))).FullName;
        var records = UnpackContainer(original,recordsFolder);
        VerifyContainer(records,PackContainer(original,recordsFolder));
        var updates = mod == null ? gear.Tables : ReadChanges(mod,records);
        if (mod == null)
        {
            // Some game BuildTables live only in the base archive. Copy just those
            // records into the patched template, using their original names.
            var missing = updates.Keys.Except(records.Keys).OrderBy(k=>k).ToArray();
            if (missing.Length > 0)
            {
                var sourceBase = gear.Index.BaseArchive;
                var originalTables = Toolkit.Records(ResourceIndex.ReadContainer(sourceBase, ResourceIndex.Buyer));
                foreach (var key in missing)
                {
                    if (!originalTables.TryGetValue(key,out var old) ||
                        !System.Text.RegularExpressions.Regex.IsMatch(old.Name, @"^[A-Za-z0-9_ -]{1,120}$") ||
                        old.Data.Length < 13 || !old.Data.AsSpan(0,13).SequenceEqual(updates[key].AsSpan(0,13)))
                        throw new InvalidDataException($"Unverified BuildTable 0x{key:X}.");
                    var dest = Path.Combine(recordsFolder, $"{records.Count}_-_{old.Name}.{Gear.BuildTable}");
                    using var fileOut = new FileStream(dest,FileMode.CreateNew);
                    fileOut.Write(old.Data);
                    records.Add(key,old.Data);
                }
                gear.AddedTables = missing.Length;
            }
        }
        foreach(var (target,data) in updates)
            if(!records.TryGetValue(target,out var current) || current.Length<13 ||
                !current.AsSpan(0,13).SequenceEqual(data.AsSpan(0,13)))
                throw new InvalidDataException($"Missing or incompatible target 0x{target:X} in {Path.GetFileName(file)}.");
        if (mod == null)
            foreach (var (key,data) in updates)
                if (System.IO.Hashing.Crc32.HashToUInt32(data) != gear.Checksums[key])
                    throw new InvalidDataException($"Corrupt BuildTable 0x{key:X}.");
        int count = ApplyChanges(records,updates,recordsFolder);
        var packed = PackContainer(original,recordsFolder);
        VerifyContainer(records,packed);
        File.WriteAllBytes(file,packed);
        changed.Add(id,records);
        return count;
    }

    static Dictionary<ulong, ForgeEntry> Index(string file, string dir, bool extract = false)
    {
        var folder = Directory.CreateDirectory(dir).FullName;
        var entries = Toolkit.Index(folder,file,extract);
        var size = new FileInfo(file).Length;
        if (entries.Count == 0 || entries.Values.Any(e =>
                e.Offset < 0 || e.LengthOnDisk < 0 || e.Offset > size - e.LengthOnDisk))
            throw new InvalidDataException("Invalid forge index: " + file);
        return entries;
    }

    static object CompareBase(string installed, string supplied)
    {
        // UE includes a complete, already-packed base. Do not silently replace or merge it.
        var oldIndex = Index(installed, "base-original");
        var newIndex = Index(supplied, "base-supplied");
        int missing = oldIndex.Keys.Except(newIndex.Keys).Count();
        int added = newIndex.Keys.Except(oldIndex.Keys).Count();
        Console.WriteLine($"Base forge IDs: installed {oldIndex.Count}, supplied {newIndex.Count}, absent {missing}, added {added}.");
        return new { installed = oldIndex.Count, supplied = newIndex.Count, missing, added, deployed = false };
    }

    static Dictionary<ulong, byte[]> UnpackContainer(byte[] source, string folder)
    {
        Console.WriteLine("Unpacking the nested database (this writes many small temporary files)...");
        Toolkit.Extract(source,folder);
        var records = Toolkit.Records(source).ToDictionary(p => p.Key, p => p.Value.Data);
        if (records.Count == 0 || Directory.EnumerateFiles(folder).Count() != records.Count)
            throw new InvalidDataException("On-disk and in-memory record counts differ.");
        return records;
    }

    static byte[] PackContainer(byte[] source, string folder) => Toolkit.Pack(source,folder);

    static Dictionary<ulong, byte[]> ReadChanges(ZipArchive mod, Dictionary<ulong, byte[]> records)
    {
        var updates = new Dictionary<ulong, byte[]>();
        foreach (var item in mod.Entries.Where(e => e.FullName.StartsWith("UE 3.0/DBContainer/") && e.Name != ""))
        {
            using var stream = item.Open();
            var bytes = new byte[checked((int)item.Length)];
            stream.ReadExactly(bytes);
            if (bytes.Length < 13 || bytes[0] != 0 || BitConverter.ToUInt32(bytes, 9) != GroupType)
                throw new InvalidDataException("Unexpected DBUnlockableGroup format.");
            ulong id = BitConverter.ToUInt64(bytes, 1);
            if (!records.TryGetValue(id, out var current) || current.Length < 13 ||
                !current.AsSpan(0, 13).SequenceEqual(bytes.AsSpan(0, 13)) || !updates.TryAdd(id, bytes))
                throw new InvalidDataException($"Missing, duplicate or incompatible record 0x{id:X}.");
        }
        if (updates.Count != 235) throw new InvalidDataException("Unexpected number of mod records.");
        return updates;
    }

    static int ApplyChanges(Dictionary<ulong, byte[]> expected, Dictionary<ulong, byte[]> changes, string folder)
    {
        // Match on embedded IDs. UE's filenames and numeric ordering differ from the originals.
        var seen = new HashSet<ulong>();
        int changed = 0;
        foreach (var path in Directory.EnumerateFiles(folder, "*." + BitConverter.ToUInt32(changes.First().Value,9)))
        {
            var current = File.ReadAllBytes(path);
            if (current.Length < 13 || current[0] != 0) continue;
            ulong id = BitConverter.ToUInt64(current, 1);
            if (!changes.TryGetValue(id, out var replacement)) continue;
            if (!seen.Add(id)) throw new InvalidDataException("Ambiguous extracted record.");
            EqualBytes(expected[id], current, "original extracted record");
            if (current.AsSpan().SequenceEqual(replacement)) continue;
            File.WriteAllBytes(path, replacement);
            expected[id] = replacement;
            changed++;
        }
        if (seen.Count != changes.Count) throw new InvalidDataException($"Found {seen.Count}/{changes.Count} mod targets.");
        return changed;
    }

    static void VerifyContainer(Dictionary<ulong, byte[]> expected, byte[] packed)
    {
        var actual = Toolkit.Records(packed);
        if (actual.Count != expected.Count) throw new InvalidDataException("Container record count changed.");
        foreach (var (id, bytes) in expected)
            if (!actual.TryGetValue(id, out var record) || !bytes.AsSpan().SequenceEqual(record.Data))
                throw new InvalidDataException($"Unexpected content for record 0x{id:X}.");
    }

    static byte[] Payload(FileStream file, ForgeEntry entry)
    {
        file.Position = entry.Offset;
        var bytes = new byte[entry.LengthOnDisk];
        file.ReadExactly(bytes);
        return bytes;
    }

    static void EqualBytes(byte[] expected, byte[] actual, string what)
    {
        if (!expected.AsSpan().SequenceEqual(actual)) throw new InvalidDataException("Mismatch in " + what);
    }

    static int VerifyPatch(string before, Dictionary<ulong, ForgeEntry> original, string after,
        Dictionary<ulong, ForgeEntry> rebuilt, Dictionary<ulong, Dictionary<ulong,byte[]>> changed, Dictionary<ulong,byte[]> direct)
    {
        if (original.Count != rebuilt.Count) throw new InvalidDataException("Patch entry count changed.");
        using var input = File.OpenRead(before);
        using var output = File.OpenRead(after);
        int prefetch = 0;
        foreach (var (id, old) in original)
        {
            if (!rebuilt.TryGetValue(id, out var entry) || entry.Extension != old.Extension || entry.Name != old.Name)
                throw new InvalidDataException($"Entry 0x{id:X} missing or changed type/name.");
            var bytes = Payload(output, entry);
            if (changed.TryGetValue(id,out var expected)) VerifyContainer(expected, bytes);
            else if (direct.TryGetValue(id,out var replacement)) EqualBytes(replacement,bytes,old.Name);
            else if (id == 0x91 && old.Name == "PrefetchingFileInfos")
            {
                prefetch = VerifyPrefetch(Payload(input, old), bytes);
            }
            else EqualBytes(Payload(input, old), bytes, old.Name);
        }
        if (prefetch == 0) throw new InvalidDataException("No prefetch data verified.");
        return prefetch;
    }

    static int VerifyPrefetch(byte[] original, byte[] candidate)
    {
        var first = Toolkit.Prefetch(original);
        var second = Toolkit.Prefetch(candidate);
        if (first.Count == 0 || first.Count != second.Count) throw new InvalidDataException("Prefetch object count changed.");
        foreach (var pair in first)
            EqualBytes(pair.Value, second[pair.Key], "prefetch " + pair.Key);
        return first.Count;
    }

    public static void VerifySharedRecords(Gear gear, Func<ulong,byte[]> read)
    {
        var shared = gear.Children.Where(p => p.Value.Count > 1)
            .SelectMany(p => p.Value.Select(parent => (parent, child:p.Key))).GroupBy(p => p.parent);
        var seen = new Dictionary<ulong,(ulong Parent, string Name, byte[] Digest)>();
        foreach (var group in shared)
        {
            var file = gear.Assets[group.Key].Entry;
            var records = Toolkit.Records(read(group.Key));
            foreach (var (_, id) in group)
            {
                if (!records.TryGetValue(id, out var record))
                    throw new InvalidDataException($"Cannot verify shared resource 0x{id:X} in {file.Name}.");
                var digest = SHA256.HashData(record.Data);
                if (!seen.TryGetValue(id, out var prior))
                    seen.Add(id, (group.Key, record.Name, digest));
                else if (prior.Name != record.Name || !prior.Digest.AsSpan().SequenceEqual(digest))
                {
                    var previous = gear.Assets[prior.Parent].Entry;
                    if (previous.Archive == file.Archive) throw new Gear.Variation(previous,file);
                    string first = $"{gear.Owners[prior.Parent]} / {gear.Assets[prior.Parent].Name}";
                    string second = $"{gear.Owners[group.Key]} / {gear.Assets[group.Key].Name}";
                    throw new InvalidDataException($"Conflicting shared resource 0x{id:X} in {first} and {second}.");
                }
            }
        }
    }

    static int BuildResources(string originals, string candidate, Gear gear)
    {
        Console.WriteLine("Building and verifying the resources patch...");
        var source = Path.Combine(originals,Gear.Resources);
        var output = Path.Combine(candidate,Gear.Resources);
        var initial = Index(source, "original-resources", extract:true);
        var folder = Path.GetFullPath(Path.Combine("original-resources",Gear.Resources));
        var assets = new Dictionary<ulong,(string Name,long Size,byte[] Digest)>();
        var extracted = new Dictionary<ulong,string>();
        int index = initial.Count;
        foreach(var (id,(name,item)) in gear.Assets.OrderBy(pair=>pair.Key))
        {
            if(initial.ContainsKey(id) || initial.Values.Any(e=>string.Equals(e.Name,name,StringComparison.OrdinalIgnoreCase)))
                throw new InvalidDataException($"Resource {name} already exists in the resources patch.");
            var file = Path.Combine(folder,$"{index++}_-_{name}.data");
            using var input = item.Open();
            using var copy = new FileStream(file,FileMode.CreateNew);
            using var hash = IncrementalHash.CreateHash(HashAlgorithmName.SHA256);
            var crc = new System.IO.Hashing.Crc32();
            var block = new byte[1024*1024];
            int read;
            while((read=input.Read(block)) > 0)
            {
                if(copy.Length + read > item.Length) throw new InvalidDataException("Invalid asset size.");
                copy.Write(block,0,read);
                hash.AppendData(block,0,read);
                crc.Append(block.AsSpan(0,read));
            }
            if(copy.Length != item.Length || crc.GetCurrentHashAsUInt32()!=item.Crc32)
                throw new InvalidDataException("Corrupt gear asset " + name);
            assets.Add(id,(name,item.Length,hash.GetHashAndReset()));
            extracted.Add(id,file);
        }
        VerifySharedRecords(gear,id=>File.ReadAllBytes(extracted[id]));
        Toolkit.PackForge(folder,output);
        var final = Index(output,"reopened-resources");
        if(final.Count != initial.Count + assets.Count)
            throw new InvalidDataException("Unexpected resources patch size.");
        using var before = File.OpenRead(source);
        using var after = File.OpenRead(output);
        foreach(var (id,old) in initial)
        {
            if(!final.TryGetValue(id,out var entry) || entry.Extension != old.Extension || entry.Name != old.Name)
                throw new InvalidDataException($"Existing resource 0x{id:X} changed.");
            if(id == 0x91 && old.Name=="PrefetchingFileInfos")
                VerifyPrefetch(Payload(before,old),Payload(after,entry));
            else EqualBytes(Payload(before,old),Payload(after,entry),old.Name);
        }
        foreach(var (id,(name,size,digest)) in assets)
        {
            if(!final.TryGetValue(id,out var entry) || entry.Name!=name || entry.LengthOnDisk!=size)
                throw new InvalidDataException($"New resource {name} missing or invalid.");
            after.Position=entry.Offset;
            using var hash = IncrementalHash.CreateHash(HashAlgorithmName.SHA256);
            var block = new byte[1024*1024];
            long remaining=size;
            while(remaining>0)
            {
                int read = (int)Math.Min(block.Length,remaining);
                after.ReadExactly(block,0,read);
                hash.AppendData(block,0,read);
                remaining-=read;
            }
            EqualBytes(digest,hash.GetHashAndReset(),name);
        }
        return final.Count;
    }
}
