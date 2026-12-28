// Embedded by live.ps1. Only speech events and text cross the process boundary.
using System;
using System.IO;
using System.Text;
using System.Speech.Recognition;
using System.Speech.Synthesis;

public static class LiveSpeech {
    public static void Run(SpeechRecognitionEngine reader, SpeechSynthesizer voice) {
        object gate = new object();
        long epoch = 0;
        Prompt playing = null;
        reader.SpeechDetected += delegate {
            lock (gate) {
                ++epoch;
                bool interrupted = playing != null;
                if (interrupted) {
                    playing = null;
                    voice.SpeakAsyncCancelAll();
                }
                Console.WriteLine("Begin|" + epoch + "|" + (interrupted ? "1" : "0"));
            }
        };
        reader.AudioLevelUpdated += delegate(object sender, AudioLevelUpdatedEventArgs e) {
            Console.WriteLine("Input|" + e.AudioLevel);
        };
        reader.SpeechHypothesized += delegate(object sender, SpeechHypothesizedEventArgs e) {
            lock (gate) Console.WriteLine("Partial|" + epoch + "|" + e.Result.Text);
        };
        reader.SpeechRecognized += delegate(object sender, SpeechRecognizedEventArgs e) {
            lock (gate) Console.WriteLine("Final|" + epoch + "|" + e.Result.Text);
        };
        reader.SpeechRecognitionRejected += delegate {
            lock (gate) Console.WriteLine("Final|" + epoch + "|");
        };
        reader.RecognizeCompleted += delegate {
            Console.WriteLine("Error|Continuous recognition stopped.");
        };
        voice.SpeakCompleted += delegate(object sender, SpeakCompletedEventArgs e) {
            lock (gate) {
                // Cancellation callbacks may arrive after the replacement started.
                if (playing != e.Prompt) return;
                playing = null;
                Console.WriteLine(e.Error == null ? "Listening|Microphone active" : "Error|Playback failed.");
            }
        };
        using (var commands = new StreamReader(Console.OpenStandardInput(), Encoding.UTF8)) {
            reader.SetInputToDefaultAudioDevice();
            reader.RecognizeAsync(RecognizeMode.Multiple);
            Console.WriteLine("Ready|");
            string line;
            while ((line = commands.ReadLine()) != null) {
                lock (gate) {
                    if (line == "Cancel") {
                        playing = null;
                        voice.SpeakAsyncCancelAll();
                        Console.WriteLine("Listening|Microphone active");
                        continue;
                    }
                    int split = line.IndexOf('|');
                    long requested;
                    if (split < 1 || !long.TryParse(line.Substring(0, split), out requested)) continue;
                    // The microphone can preempt an old command still in the pipe.
                    if (requested != epoch) continue;
                    string message = line.Substring(split + 1);
                    if (playing != null) voice.SpeakAsyncCancelAll();
                    playing = new Prompt(message);
                    voice.SpeakAsync(playing);
                    Console.WriteLine("Speaking|" + message);
                }
            }
        }
    }
}
