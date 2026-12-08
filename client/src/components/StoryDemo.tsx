import { useRef, useState } from "react";
import { Play, Sparkles } from "lucide-react";

const PLAYBACK_ERROR =
  "The sample couldn't play. Please try again, or use the video controls.";

export default function StoryDemo() {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [hasStarted, setHasStarted] = useState(false);
  const [isStarting, setIsStarting] = useState(false);
  const [playbackError, setPlaybackError] = useState<string | null>(null);

  function showPlaybackError() {
    setIsStarting(false);
    setPlaybackError(PLAYBACK_ERROR);
  }

  function playSample() {
    const video = videoRef.current;
    if (!video) {
      showPlaybackError();
      return;
    }

    setPlaybackError(null);
    setIsStarting(true);
    try {
      // A retry may need to reload media that was previously unavailable.
      if (video.error) video.load();
      // Call directly from the user's click; never autoplay or generate a story.
      void video.play().catch(showPlaybackError);
    } catch {
      showPlaybackError();
    }
  }

  return (
    <section
      id="sample-story"
      aria-labelledby="sample-story-title"
      className="relative scroll-mt-24 rounded-3xl border-4 border-white/20 bg-white shadow-2xl"
    >
      <div className="px-5 pt-5 pb-4 sm:px-6">
        <p className="flex items-center gap-2 text-xs sm:text-sm font-semibold text-purple-700 mb-2">
          <Sparkles className="w-4 h-4 text-pink-500" aria-hidden="true" />
          Sample story · fictional character
        </p>
        <h2
          id="sample-story-title"
          className="text-2xl sm:text-3xl font-bold text-slate-900 leading-tight"
          style={{ fontFamily: "'Fredoka', sans-serif" }}
        >
          Nova and the Lost Star
        </h2>
      </div>

      <div className="relative aspect-video mx-3 overflow-hidden rounded-2xl bg-slate-950">
        <video
          ref={videoRef}
          className="block h-full w-full object-contain"
          aria-label="Nova and the Lost Star — fictional sample adventure"
          aria-describedby="sample-story-help"
          controls
          playsInline
          preload="none"
          poster="/media/demo/star-rescue-poster.webp"
          onPlaying={() => {
            // Only real media playback dismisses the initial play badge.
            setHasStarted(true);
            setIsStarting(false);
            setPlaybackError(null);
          }}
          onPause={() => setIsStarting(false)}
          onError={showPlaybackError}
        >
          <source src="/media/demo/star-rescue-v2.mp4" type="video/mp4" />
          <track
            kind="captions"
            src="/media/demo/star-rescue-v2.vtt"
            srcLang="en"
            label="English"
            default
          />
          Your browser does not support this video. Try a browser with MP4 playback.
        </video>

        {!hasStarted && !playbackError && (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center pb-10">
            <button
              type="button"
              aria-label="Watch a sample adventure"
              aria-busy={isStarting}
              onClick={playSample}
              className="pointer-events-auto flex items-center gap-2 rounded-full bg-white/95 px-5 py-3 text-sm sm:text-base font-bold text-purple-800 shadow-xl hover:bg-purple-50 transition-colors focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-yellow-300 focus-visible:ring-offset-2 focus-visible:ring-offset-purple-800"
            >
              <Play className="w-5 h-5 fill-current" aria-hidden="true" />
              {isStarting ? "Loading sample…" : "Play story"}
            </button>
          </div>
        )}
      </div>

      <div className="px-5 pt-4 pb-5 sm:px-6">
        <p id="sample-story-help" className="text-sm text-slate-600 leading-relaxed">
          Press play to hear narration and music. No sign-in needed.
          <span className="block mt-1 text-xs text-slate-500">
            Use the player controls to pause, mute, turn on captions or go fullscreen.
          </span>
        </p>
        {playbackError && (
          <div className="mt-3 rounded-xl border border-purple-200 bg-purple-50 p-3">
            <p role="alert" className="text-sm text-purple-900">
              {playbackError}
            </p>
            <button
              type="button"
              onClick={playSample}
              aria-label="Retry sample adventure"
              className="mt-2 rounded-md px-2 py-1 text-sm font-bold text-purple-700 underline underline-offset-4 hover:text-purple-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-purple-600"
            >
              Try again
            </button>
          </div>
        )}
      </div>
    </section>
  );
}
