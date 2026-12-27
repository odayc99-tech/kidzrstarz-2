import { useEffect, useRef, useState } from "react";
import { Check, Headphones, Heart, Pause, Play, Sparkles, Sun } from "lucide-react";
import { NARRATOR_CHOICES, type NarratorPresetId } from "@shared/narratorPresets";

export interface NarratorPickerProps {
  selectedId?: NarratorPresetId;
  onChange: (id: NarratorPresetId) => void;
  disabled?: boolean;
}

// "robot" and "bedtime" are the slots now voiced by Poppy and Daisy.
const icons = { playful: Sparkles, robot: Sun, bedtime: Heart };
const palettes = {
  playful: "from-pink-100 to-orange-50 text-pink-700",
  robot: "from-amber-100 to-yellow-50 text-amber-600",
  bedtime: "from-rose-100 to-pink-50 text-rose-600",
};

export function NarratorPicker({ selectedId, onChange, disabled }: NarratorPickerProps) {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const requestRef = useRef(0);
  const [playingId, setPlayingId] = useState<NarratorPresetId | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const audio = new Audio();
    audio.preload = "none";
    audioRef.current = audio;
    const finished = () => setPlayingId(null);
    const failed = () => {
      setPlayingId(null);
      setError("This sample could not play. Please try again.");
    };
    audio.addEventListener("ended", finished);
    audio.addEventListener("error", failed);
    return () => {
      requestRef.current += 1;
      audio.pause();
      audio.removeEventListener("ended", finished);
      audio.removeEventListener("error", failed);
      audio.removeAttribute("src");
      audio.load();
      audioRef.current = null;
    };
  }, []);

  const toggleSample = async (id: NarratorPresetId, path: string) => {
    const audio = audioRef.current;
    if (!audio) return;
    const request = ++requestRef.current;
    setError(null);
    audio.pause();
    if (playingId === id) {
      setPlayingId(null);
      return;
    }
    setPlayingId(null);
    audio.src = path;
    audio.currentTime = 0;
    try {
      await audio.play();
      if (request === requestRef.current) setPlayingId(id);
    } catch {
      if (request === requestRef.current) {
        setPlayingId(null);
        setError("This sample could not play. Please try again.");
      }
    }
  };

  return (
    <section aria-labelledby="narrator-heading">
      <div className="mb-4">
        <h3 id="narrator-heading" className="flex items-center gap-2 font-bold text-slate-900">
          <Headphones className="h-5 w-5 text-purple-600" /> Meet your storytellers
        </h3>
        <p className="mt-1 text-sm text-slate-600">Listen to a little magic, then choose the voice for your adventure.</p>
      </div>
      <div className="grid gap-3 sm:grid-cols-3" role="group" aria-label="Story narrator">
        {NARRATOR_CHOICES.map(narrator => {
          const Icon = icons[narrator.id];
          const selected = selectedId === narrator.id;
          const playing = playingId === narrator.id;
          return (
            <div key={narrator.id} className={`overflow-hidden rounded-2xl border-2 bg-white transition-shadow ${selected ? "border-purple-500 shadow-md ring-2 ring-purple-100" : "border-slate-200 hover:border-purple-300"}`}>
              <button type="button" disabled={disabled} aria-pressed={selected} onClick={() => onChange(narrator.id)} className="relative block w-full p-4 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-purple-600 disabled:opacity-60">
                <div className={`mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-gradient-to-br ${palettes[narrator.id]}`}><Icon className="h-6 w-6" /></div>
                {selected && <span className="absolute right-3 top-3 rounded-full bg-purple-600 p-1 text-white"><Check className="h-3.5 w-3.5" aria-label="Selected" /></span>}
                <p className="font-bold text-slate-900">{narrator.name}</p>
                <p className="mt-0.5 text-xs font-semibold text-purple-700">{narrator.label}</p>
                <p className="mt-2 min-h-12 text-xs leading-relaxed text-slate-600">{narrator.description}</p>
              </button>
              <div className="px-3 pb-3">
                <button type="button" disabled={disabled} onClick={() => void toggleSample(narrator.id, narrator.samplePath)} aria-label={`${playing ? "Pause" : "Hear"} ${narrator.name}'s voice sample`} aria-pressed={playing} className="flex w-full items-center justify-center gap-2 rounded-xl bg-purple-50 px-3 py-2.5 text-xs font-bold text-purple-700 transition-colors hover:bg-purple-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-purple-600 disabled:opacity-60">
                  {playing ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
                  {playing ? "Pause sample" : "Hear this voice"}
                </button>
              </div>
            </div>
          );
        })}
      </div>
      <p className="sr-only" role="status">{playingId ? `Playing ${NARRATOR_CHOICES.find(narrator => narrator.id === playingId)?.name}'s sample` : "No narrator sample playing"}</p>
      {error && <p role="alert" className="mt-3 text-sm text-amber-800">{error}</p>}
    </section>
  );
}
