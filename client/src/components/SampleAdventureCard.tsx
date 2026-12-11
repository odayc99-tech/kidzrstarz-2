import { useState } from "react";
import { ArrowRight } from "lucide-react";
import { Card } from "@/components/ui/card";
import type { SampleAdventure } from "@/data/sampleAdventures";

interface SampleAdventureCardProps {
  adventure: SampleAdventure;
}

export default function SampleAdventureCard({ adventure }: SampleAdventureCardProps) {
  const [failedImage, setFailedImage] = useState<string | null>(null);
  const imageUnavailable = failedImage === adventure.image;

  return (
    <Card className="overflow-hidden hover:shadow-lg transition-shadow h-full flex flex-col">
      <div className="relative aspect-video bg-gradient-to-br from-purple-50 to-blue-50 overflow-hidden">
        {imageUnavailable ? (
          <p role="status" className="h-full flex items-center justify-center p-6 text-center text-slate-600 text-sm">
            Artwork unavailable. You can still choose this adventure.
          </p>
        ) : (
          <img
            key={adventure.image}
            src={adventure.image}
            alt={`Fictional sample illustration for ${adventure.title}`}
            loading="lazy"
            decoding="async"
            onError={() => setFailedImage(adventure.image)}
            className="w-full h-full object-contain"
          />
        )}
        <span className="absolute top-3 left-3 bg-white/95 text-purple-700 px-3 py-1 rounded-full text-xs font-semibold shadow-sm">
          Fictional sample
        </span>
      </div>
      <div className="p-6 flex flex-col flex-grow">
        <h3 className="text-xl font-bold text-slate-900 mb-3">{adventure.title}</h3>
        <p className="text-slate-600 mb-6 flex-grow">{adventure.description}</p>
        <a
          href={`/upload?theme=${encodeURIComponent(adventure.id)}`}
          aria-label={`Choose ${adventure.title}`}
          className="inline-flex items-center justify-center gap-2 rounded-full bg-purple-600 hover:bg-purple-700 text-white font-medium px-4 py-3 transition-colors focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-purple-600"
        >
          Choose this adventure
          <ArrowRight aria-hidden="true" className="w-4 h-4" />
        </a>
      </div>
    </Card>
  );
}
