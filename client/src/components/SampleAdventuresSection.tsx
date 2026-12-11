import { useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import SampleAdventureCard from "./SampleAdventureCard";
import { sampleAdventures } from "@/data/sampleAdventures";

export default function SampleAdventuresSection() {
  const [page, setPage] = useState(0);
  const itemsPerPage = 3;
  const totalPages = Math.ceil(sampleAdventures.length / itemsPerPage);
  const visibleAdventures = sampleAdventures.slice(page * itemsPerPage, (page + 1) * itemsPerPage);

  return (
    <section id="sample-adventures" aria-labelledby="sample-adventures-heading" className="py-20 bg-gradient-to-b from-white to-purple-50/50">
      <div className="container">
        <div className="text-center mb-12">
          <p className="text-purple-600 font-semibold mb-3">Fictional sample adventures</p>
          <h2 id="sample-adventures-heading" className="text-4xl md:text-5xl font-bold text-slate-900 mb-4">
            Imagine Their Next Adventure
          </h2>
          <p className="text-lg text-slate-600 max-w-2xl mx-auto">
            These illustrations feature fictional characters—not customer photos or before-and-after results.
            Choose a theme to create your child's own personalized storybook.
          </p>
        </div>
        <div className="grid md:grid-cols-3 gap-6 mb-8">
          {visibleAdventures.map((adventure) => (
            <SampleAdventureCard key={adventure.id} adventure={adventure} />
          ))}
        </div>
        {totalPages > 1 && (
          <nav aria-label="Sample adventure pages" className="flex items-center justify-center gap-4">
            <Button
              variant="outline"
              size="icon"
              aria-label="Previous sample adventures"
              onClick={() => setPage((current) => Math.max(0, current - 1))}
              disabled={page === 0}
              className="rounded-full"
            >
              <ChevronLeft aria-hidden="true" className="w-5 h-5" />
            </Button>
            <div className="flex gap-1">
              {Array.from({ length: totalPages }).map((_, index) => (
                <button
                  key={index}
                  type="button"
                  onClick={() => setPage(index)}
                  aria-label={`Sample adventures page ${index + 1}`}
                  aria-current={page === index ? "page" : undefined}
                  className="flex h-10 min-w-10 items-center justify-center rounded-full focus-visible:outline-2 focus-visible:outline-purple-600"
                >
                  <span aria-hidden="true" className={`h-2 rounded-full transition-all ${page === index ? "bg-purple-600 w-8" : "bg-slate-300 w-2"}`} />
                </button>
              ))}
            </div>
            <Button
              variant="outline"
              size="icon"
              aria-label="Next sample adventures"
              onClick={() => setPage((current) => Math.min(totalPages - 1, current + 1))}
              disabled={page === totalPages - 1}
              className="rounded-full"
            >
              <ChevronRight aria-hidden="true" className="w-5 h-5" />
            </Button>
          </nav>
        )}
      </div>
    </section>
  );
}
