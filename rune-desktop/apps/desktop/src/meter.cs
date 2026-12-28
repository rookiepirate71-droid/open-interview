// Embedded in the speech worker. Forward levels only, never microphone samples.
using System;
using System.IO;
using System.Media;
using System.Speech.Recognition;
using System.Diagnostics;
using System.Threading;

public static class Meter {
    public static void Attach(SpeechRecognitionEngine reader) {
        reader.AudioLevelUpdated += delegate(object sender, AudioLevelUpdatedEventArgs e) {
            Console.WriteLine("Input|" + e.AudioLevel);
        };
    }
    public static void Play(MemoryStream wave, bool diagnostic, bool input) {
        wave.Position = 12;
        var r = new BinaryReader(wave);
        int rate = 0, length = 0;
        while (wave.Position + 8 <= wave.Length) {
            string tag = new string(r.ReadChars(4));
            int n = r.ReadInt32();
            long next = wave.Position + n + (n & 1);
            if (tag == "fmt ") {
                if (r.ReadInt16() != 1 || r.ReadInt16() != 1) throw new Exception("Expected mono PCM.");
                rate = r.ReadInt32();
                wave.Position += 6;
                if (r.ReadInt16() != 16) throw new Exception("Expected 16-bit speech.");
            }
            if (tag == "data") { length = n; break; }
            wave.Position = next;
        }
        if (rate < 8000 || length < 2) throw new Exception("Empty speech output.");
        byte[] samples = r.ReadBytes(length);
        wave.Position = 0;
        using (var player = new SoundPlayer(wave)) {
            System.Threading.Tasks.Task playback = null;
            if (!diagnostic) {
                player.Load();
                playback = System.Threading.Tasks.Task.Factory.StartNew(player.PlaySync);
            }
            var clock = Stopwatch.StartNew();
            int stride = 2 * (rate / 30);
            for (int i=0; i<samples.Length; i+=stride) {
                double energy=0;
                int end=Math.Min(i+stride,samples.Length);
                for (int j=i; j+1<end; j+=2) {
                    double x=BitConverter.ToInt16(samples,j);
                    energy+=x*x;
                }
                Console.WriteLine((input ? "Input|" : "Output|") + Math.Min(100,(int)(Math.Sqrt(energy*2/(end-i))/65)));
                int delay=(int)(end*500L/rate-clock.ElapsedMilliseconds);
                if (!diagnostic && delay>0) Thread.Sleep(delay);
            }
            if (playback != null) playback.Wait();
        }
    }
}
