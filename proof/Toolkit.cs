using System;
using System.Collections.Generic;
using System.IO;
using System.Reflection;
using System.Runtime.Loader;
using System.Threading.Tasks;

internal sealed record ForgeEntry(ulong ID, long Offset, int LengthOnDisk, uint Extension, string Name);
internal sealed record GameRecord(string Name, uint Type, byte[] Data);

// This is the only code coupled to the 1.3.7 API. Program extracts the pinned
// user ZIP into a fresh workspace before loading anything from it.
internal static class Toolkit
{
    static Assembly assembly = null!;
    static object game = null!;
    static Type TypeOf(string name) => assembly.GetType("AnvilToolkit." + name, throwOnError:true)!;
    static Type Container(string name) => TypeOf("FileTypes.AnvilNext.Containers." + name);
    static dynamic Create(string name, params object[] args) => Activator.CreateInstance(Container(name), args)!;
    static FieldInfo Field(string owner, string field) =>
        TypeOf("Utils." + owner).GetField(field, BindingFlags.Public | BindingFlags.Static)
            ?? throw new InvalidDataException("Missing toolkit field " + field);

    public static void Initialize(string folder)
    {
        var libs = Path.Combine(folder, "Libs");
        AssemblyLoadContext.Default.Resolving += (context, name) =>
        {
            if (string.IsNullOrEmpty(name.Name) || Path.GetFileName(name.Name) != name.Name) return null;
            var path = Path.Combine(libs, name.Name + ".dll");
            return File.Exists(path) ? context.LoadFromAssemblyPath(path) : null;
        };
        assembly = AssemblyLoadContext.Default.LoadFromAssemblyPath(Path.Combine(folder,"AnvilToolkit.dll"));
        if (assembly.GetName().Version != new Version(1,3,7,0))
            throw new InvalidDataException("Unexpected toolkit version.");
        game = Enum.Parse(TypeOf("Utils.Game"),"GhostReconBreakpoint");
        Field("DataStorage","ActiveGame").SetValue(null,game);
        Field("DataStorage","OodleLocation").SetValue(null,Path.Combine(libs,"oo2core_7_win64.dll"));
        var resolve = TypeOf("Compressions.OodleDllResolver").GetMethod("TryResolveFrom", [typeof(string), typeof(int)]);
        if (resolve?.Invoke(null,[libs,7]) is not true)
            throw new InvalidOperationException("Could not initialize the supplied compression library.");
        foreach (var field in new[] {Field("HashedData","HashedStrings"),Field("GameFileList","List")})
            field.SetValue(null, Activator.CreateInstance(field.FieldType));
    }

    public static Dictionary<ulong,GameRecord> Records(byte[] data)
    {
        var result = new Dictionary<ulong,GameRecord>();
        foreach (dynamic pair in Create("DataFile",data,game).FilesByID)
        {
            dynamic value = pair.Value;
            result.Add((ulong)pair.Key, new GameRecord(value.Name,value.Type,value.Data));
        }
        return result;
    }

    public static Dictionary<ulong,ForgeEntry> Index(string folder, string file, bool extract)
    {
        dynamic forge = Create("ForgeFile");
        forge.ShowMessages = false;
        forge.Deserialize(folder,file,(dynamic)game,false,false,!extract);
        if (forge.Directories == null) throw new InvalidDataException("Cannot read " + file);
        var entries = new Dictionary<ulong,ForgeEntry>();
        foreach (dynamic directory in forge.Directories)
            foreach (dynamic e in directory.Entries)
                entries.Add((ulong)e.ID, new ForgeEntry(e.ID,e.Offset,e.LengthOnDisk,e.Extension,e.Name));
        return entries;
    }

    public static void PackForge(string folder, string file)
    {
        dynamic forge = Create("ForgeFile");
        forge.ShowMessages = false;
        Task work = forge.Serialize(folder,file,(dynamic)game);
        work.GetAwaiter().GetResult();
    }

    public static void Extract(byte[] source,string folder)
    {
        dynamic reader = Create("DataFile",game);
        // Avoid the GUI constructor which schedules a second extraction.
        Container("DataFile").GetProperty("ExtractFolder")!.SetValue((object)reader,folder);
        using var input = new MemoryStream(source,writable:false);
        (bool failed,string message) result = reader.Deserialize(input);
        if (result.failed) throw new InvalidDataException(result.message);
    }

    public static byte[] Pack(byte[] source,string folder)
    {
        using var input = new BinaryReader(new MemoryStream(source,writable:false));
        dynamic metadata = Container("DataFile").GetMethod("GetMetaData")!.Invoke(null,[input,game])!;
        using var output = new MemoryStream();
        (bool failed,string message) result = Create("DataFile",game).Serialize(output,folder,metadata,false);
        if (result.failed) throw new InvalidDataException(result.message);
        return output.ToArray();
    }

    public static Dictionary<ulong,byte[]> Prefetch(byte[] data)
    {
        var result = new Dictionary<ulong,byte[]>();
        foreach (dynamic item in Create("PrefetchingFileInfos",data,game).Objects)
            result.Add((ulong)item.ID,(byte[])item.WriteData());
        return result;
    }
}
