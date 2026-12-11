export interface SampleAdventure {
  id: string;
  title: string;
  description: string;
  image: string;
}

// Public, fictional illustrations already bundled with the site. These are not
// customer photos, testimonials, or before-and-after transformation examples.
export const sampleAdventures: SampleAdventure[] = [
  {
    id: "dinosaur",
    title: "Dinosaur Land",
    description: "Imagine a prehistoric adventure filled with friendly dinosaurs, discovery, and a little courage.",
    image: "/images/themes/dinosaur.webp",
  },
  {
    id: "underwater",
    title: "Underwater Adventure",
    description: "Dive into a colorful underwater world of ocean friends and sparkling surprises.",
    image: "/images/themes/underwater.webp",
  },
  {
    id: "fairytale",
    title: "Fairy Tale",
    description: "Step into a magical kingdom where kindness and imagination lead the way.",
    image: "/images/themes/fairytale.webp",
  },
  {
    id: "space",
    title: "Space Explorer",
    description: "Blast off into a galaxy of twinkling stars, new discoveries, and out-of-this-world fun.",
    image: "/images/themes/space.webp",
  },
  {
    id: "santa-sleigh",
    title: "Santa's Missing Sleigh",
    description: "Follow sparkling clues with Santa and a friendly reindeer on a festive holiday adventure.",
    image: "/images/themes/santa-sleigh.webp",
  },
  {
    id: "birthday-blastoff",
    title: "Birthday Blastoff",
    description: "Hop aboard a pretend party rocket for birthday wishes, friendship, and sparkling surprises.",
    image: "/images/themes/birthday-blastoff.webp",
  },
];
