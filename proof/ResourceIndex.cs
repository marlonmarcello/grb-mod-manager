#nullable enable
using System;
using System.Collections.Generic;
using System.IO;
using System.Text;
using System.Security.Cryptography;

// Only read the directory of the base resources. ATK never opens this large archive.
// Breakpoint v27 stores parallel entry and name arrays in the first directory.
internal static class ResourceIndex
{
    public const ulong Animations = 0x1DE8F05D119;
    public const uint Equipment = 0x24AECB7C;
    public const ulong Teammate = 0x165C84D83A1;
    public const ulong Buyer = 0x1C621EA3E3A;
    const int Start = 0x476, EntrySize = 20, NameSize = 192;

    // Fingerprint the parts used for inference. The resource payloads are never scanned.
    static void Check(byte[] data, string expected)
    {
        if (Convert.ToHexString(SHA256.HashData(data)) != expected)
            throw new InvalidDataException("Game index differs from the supported original. Check the game files.");
    }

    public static Dictionary<ulong,uint> Resources(string path)
    {
        using var stream = File.OpenRead(path);
        var directory = ReadDirectory(stream);
        Check(directory, "DE10B43EF74F3F648F4CF776FFA5A98E38CBE1DC4A3B11B03AE60C4B987591B7");
        int count = directory.Length / (EntrySize + NameSize);
        var ids = new Dictionary<ulong,uint>(count);
        for (int i = 0; i < count; i++)
            ids.Add(BitConverter.ToUInt64(directory, i * EntrySize + 8), 0);
        return ids;
    }

    // Only the verified single-record equipment type can use a base-game
    // override. Keep every patch ID so a type mismatch cannot fall through.
    public static Dictionary<ulong,string> EquipmentNames(string path, bool patch)
    {
        using var stream = File.OpenRead(path);
        var directory = ReadDirectory(stream);
        Check(directory, patch
            ? "B320070E5B672D2A523734027F1E25508DF8AFE42861698FAC2281DA10FF2A6D"
            : "2784E5E7D40E09CB66BDA1448CC2714C3398A40516AEE107C698C26C5D0F02F8");
        int count = directory.Length / (EntrySize + NameSize);
        var map = new Dictionary<ulong,string>();
        for (int i=0; i<count; i++)
        {
            int start = count*EntrySize + i*NameSize;
            bool equipment = BitConverter.ToUInt32(directory,start+16) == Equipment;
            if (!equipment && !patch) continue;
            ulong id = BitConverter.ToUInt64(directory,i*EntrySize+8);
            map.Add(id, equipment ? Encoding.ASCII.GetString(directory,start+44,148).Split('\0')[0] : "");
        }
        return map;
    }

    static byte[] ReadDirectory(Stream stream)
    {
        using var reader = new BinaryReader(stream, Encoding.UTF8, leaveOpen:true);
        byte[] header = reader.ReadBytes(Start);
        if (header.Length != Start || !header.AsSpan(0, 8).SequenceEqual("scimitar"u8) ||
            BitConverter.ToInt32(header, 9) != 27 || BitConverter.ToInt64(header, 13) != 0x41a)
            throw new InvalidDataException("Unknown Breakpoint resources archive.");
        int count = BitConverter.ToInt32(header, 0x41a);
        if (count < 1 || count > 500000 || BitConverter.ToInt32(header, 0x446) != count ||
            BitConverter.ToInt64(header, 0x44e) != Start ||
            BitConverter.ToInt64(header, 0x466) != Start + count * EntrySize ||
            BitConverter.ToInt64(header, 0x46e) != Start + count * (EntrySize + NameSize))
            throw new InvalidDataException("Unsupported resource directory layout.");
        var bytes = new byte[count * (EntrySize + NameSize)];
        stream.ReadExactly(bytes);
        return bytes;
    }

    public static byte[] ReadContainer(string path, ulong container)
    {
        using var stream = File.OpenRead(path);
        var data = ReadDirectory(stream);
        int count = data.Length / (EntrySize + NameSize);
        for (int i = 0; i < count; i++)
        {
            int p = i * EntrySize;
            if (BitConverter.ToUInt64(data, p+8) != container) continue;
            long offset = BitConverter.ToInt64(data,p);
            int length = BitConverter.ToInt32(data,p+16);
            if (offset < Start + data.Length || length < 1 || length > (container == Animations ? 128 : 16)*1024*1024 || offset > stream.Length-length)
                throw new InvalidDataException("Invalid game container.");
            stream.Position = offset;
            byte[] result = new byte[length];
            stream.ReadExactly(result);
            Check(result, container switch {
                Animations => "33ED41B9AB64E65DA1F4DC778E5058586C65B428D46A6BF9DCFD7B7170AAE01A",
                Teammate => "11409E99073775CBDEEE2B729402C2831F599DA24DAE91403577507819A4E442",
                Buyer => "3243AC451989D199139E3CAFAD7E6553F0DD13BEF7F8CB7919B03E29294A8A94",
                _ => throw new InvalidDataException("Unsupported table source.")
            });
            return result;
        }
        throw new InvalidDataException($"Missing game container 0x{container:X}.");
    }
}
