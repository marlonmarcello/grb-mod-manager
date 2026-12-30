#nullable enable
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.IO.Compression;
using System.Linq;
using System.Runtime.CompilerServices;
using System.Security.Cryptography;
using System.Text.Json;

internal static class Program
{
    const string ModDigest = "9C48A3C70F8EED4C696FF7849915FEE0A9DB7BD5A6DF8A2A563D295AA50CC229";
    const string ToolkitDigest = "2D6D02E8086791666E60B3BE8B927BDF239C0557CE8103B52439B20BEC09E219";
    const string Patch = "DataPC_patch_01.forge";
    const string Base = "DataPC.forge";

    static string Hash(string path)
    {
        using var stream = File.OpenRead(path);
        return Convert.ToHexString(SHA256.HashData(stream));
    }

    [STAThread]
    static int Main(string[] args)
    {
        var opened = new List<ZipArchive>();
        try
        {
            if (args.Length == 7 && args[0] == "--inspect")
            {
                bool loaded = false;
                void Initialize()
                {
                    if (loaded) return;
                    if (!Path.GetFileName(args[6]).StartsWith("grb-proof-",StringComparison.Ordinal))
                        throw new InvalidOperationException("Expected a temporary folder.");
                    var kit = Path.Combine(args[6],"Toolkit");
                    PrepareToolkit(kit,args[5]);
                    Toolkit.Initialize(kit);
                    loaded = true;
                }
                var index = new GameIndex(args[2],args[3],args[4],Initialize);
                Gear.Inspect(args[1], index);
                return 0;
            }
            if (args.Length is not (3 or 4) || !Path.GetFileName(Path.TrimEndingDirectorySeparator(Directory.GetCurrentDirectory()))
                    .StartsWith("grb-proof-", StringComparison.Ordinal))
                throw new InvalidOperationException("Launch via Run-Proof.ps1 in a new temporary directory.");

            var watch = Stopwatch.StartNew();
            var work = Directory.GetCurrentDirectory();
            var toolkit = Path.Combine(work, "Toolkit");
            Console.WriteLine("Verifying and extracting AnvilToolkit...");
            PrepareToolkit(toolkit, args[2]);

            Toolkit.Initialize(toolkit);
            var inputs = args[1] == "--plan"
                ? JsonSerializer.Deserialize<Package[]>(File.ReadAllText("mods.json"))!
                : new[] { new Package(args[1], ModDigest) };
            if(inputs.Length == 0) throw new InvalidDataException("Empty selection.");
            ZipArchive? mod = null;
            var gear = new Gear(new GameIndex(args.Length == 4 ? args[3] :
                Path.Combine(args[0],"DataPC_Resources.forge"), args[0]));
            foreach(var item in inputs)
            {
                var file = File.OpenRead(item.path);
                var archive = new ZipArchive(file, ZipArchiveMode.Read);
                opened.Add(archive);
                file.Position = 0;
                if(Convert.ToHexString(SHA256.HashData(file)) != item.id)
                    throw new InvalidDataException("An archive changed. Refresh the library.");
                if(item.id == ModDigest && mod == null) mod = archive;
                else gear.Add(archive, Path.GetFileName(item.path));
            }

            var originals = Directory.CreateDirectory(Path.Combine(work, "originals")).FullName;
            var candidate = Directory.CreateDirectory(Path.Combine(work, "candidate")).FullName;
            var hashes = new Dictionary<string, string>();
            var required = new List<string>();
            if (mod != null || gear.EditsPatch) required.Add(Patch);
            if (mod != null) required.Add(Base);
            if (gear.Assets.Count > 0) required.Add(Gear.Resources);
            foreach (var name in required)
            {
                var source = Path.Combine(args[0], name);
                var copy = Path.Combine(originals, name);
                hashes[name] = Hash(source);
                File.Copy(source, copy);
                if (Hash(copy) != hashes[name]) throw new IOException("Copy verification failed for " + name);
            }
            // ATK only receives scratch paths. It may create its own Backups directories on read.
            if (mod != null)
            {
                var fullForge = mod.GetEntry("UE 3.0/DataPC.forge") ?? throw new InvalidDataException("Missing base forge.");
                fullForge.ExtractToFile(Path.Combine(candidate, Base));
            }
            var result = RunEngine(originals, candidate, mod, gear);

            foreach (var item in hashes)
                if (Hash(Path.Combine(args[0], item.Key)) != item.Value)
                    throw new IOException("Game archive changed during proof: " + item.Key);
            var report = JsonSerializer.Serialize(new
            {
                status = "passed", scope = "archive verification only", toolkit = "1.3.7",
                mods = inputs.Select(i => i.id), gameArchivesUnchanged = true, gameLaunched = false,
                elapsedSeconds = Math.Round(watch.Elapsed.TotalSeconds, 1), result,
                originals = hashes,
                candidates = hashes.Keys.ToDictionary(name => name, name => Hash(Path.Combine(candidate, name)))
            }, new JsonSerializerOptions { WriteIndented = true });
            File.WriteAllText(Path.Combine(work, "verified.json"), report);
            Console.WriteLine(report);
            return 0;
        }
        catch (Exception e)
        {
            if (args.Length == 7 && args[0] == "--inspect" && e is InvalidDataException)
                Console.WriteLine(JsonSerializer.Serialize(new { problem = e.Message }));
            Console.Error.WriteLine(e);
            return 1;
        }
        finally { foreach (var zip in opened) zip.Dispose(); }
    }

    static void PrepareToolkit(string toolkit, string zipPath)
    {
        using var zip = File.OpenRead(zipPath);
        if (Convert.ToHexString(SHA256.HashData(zip)) != ToolkitDigest)
            throw new InvalidDataException("AnvilToolkit 1.3.7 ZIP changed. Select it again.");
        if (Directory.Exists(toolkit)) throw new InvalidDataException("Expected a fresh toolkit directory.");
        zip.Position = 0;
        ZipFile.ExtractToDirectory(zip, toolkit);
    }

    sealed record Package(string path, string id);

    [MethodImpl(MethodImplOptions.NoInlining)]
    static object RunEngine(string originals, string candidate, ZipArchive? mod, Gear gear) =>
        AnvilProbe.Verify(originals, candidate, mod, gear);
}
