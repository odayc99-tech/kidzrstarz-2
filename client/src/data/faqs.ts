export interface FAQ {
  id: string;
  category: string;
  question: string;
  answer: string;
}

/**
 * Frequently asked questions organized by category.
 *
 * KidzRstarz sells a personalized animated storybook video (five illustrated
 * scenes, narration, music and the character artwork), not a single 4K image.
 * Keep answers to what the app actually does: previews and stories are free
 * before payment, the finished video is 1920x1080, the character artwork is
 * 1536x1024, and customers are not sent automated emails.
 */
export const faqs: FAQ[] = [
  // The Storybook
  {
    id: "story-1",
    category: "The Storybook",
    question: "What will I receive?",
    answer:
      "A personalized animated storybook video starring your child as a 3D animated character. The story is told across five illustrated scenes, read aloud by the storyteller voice you choose, with theme-matched background music. You'll also get the high-resolution animated character artwork (PNG) to keep. Everything can be watched and downloaded from your private storybook page.",
  },
  {
    id: "story-2",
    category: "The Storybook",
    question: "How does it work?",
    answer:
      "Upload a clear photo of your child and add their name, then pick a story theme and a storyteller voice. We create a free animated character preview and a personalized story for you to review — you can edit the story or ask for a new one. When you're happy, approve the story and pay $9.99. We then illustrate the scenes, record the narration and assemble your storybook video, usually within 5–15 minutes.",
  },
  {
    id: "story-3",
    category: "The Storybook",
    question: "Which storyteller voices can I choose?",
    answer:
      "There are three: Bubbles (playful and bubbly), Poppy (cheerful and giggly) and Daisy (warm and sweet). You can listen to a short sample of each one on the upload page before you choose, and your storybook is narrated by the voice you pick.",
  },
  {
    id: "story-4",
    category: "The Storybook",
    question: "What story themes are available?",
    answer:
      "A growing library of themes, including Adventure, Fairy Tale, Space Explorer, Underwater World, Superhero, Dinosaur Land, Pirate Treasure and Enchanted Forest, plus seasonal specials such as Santa's Missing Sleigh and Birthday Blastoff. You can pick a different theme for every storybook.",
  },
  {
    id: "story-5",
    category: "The Storybook",
    question: "Can I change the story before I pay?",
    answer:
      "Yes. Before payment you can read your personalized story, edit it, or ask us to write a new one. You approve the final story first, and the video is generated from the story you approve.",
  },
  {
    id: "story-6",
    category: "The Storybook",
    question: "How long is the storybook video?",
    answer:
      "Most storybooks are about a minute long. Each one is written for children roughly ages 3–8 and is told across five illustrated scenes, each with its own narration.",
  },
  {
    id: "story-7",
    category: "The Storybook",
    question: "Can I share my storybook with family and friends?",
    answer:
      "Yes. If you create a free account, your storybook page has a Share button that copies a private link you can send to family and friends so they can watch it. You can also download the MP4 and share it yourself.",
  },

  // Privacy & Security
  {
    id: "privacy-1",
    category: "Privacy & Security",
    question: "Is my child's photo secure and private?",
    answer:
      "Yes. Photos are stored in private storage, encrypted in transit, and used only to create your child's animated character and storybook. They are never sold, shared with other customers, or made public.",
  },
  {
    id: "privacy-2",
    category: "Privacy & Security",
    question: "What happens to my child's photo after my storybook is made?",
    answer:
      "Your original photo stays in private storage with your order, and it is never shown to other customers. If you'd like it removed, email help@kidzrstarz.com with your order number and we'll delete your photo and storybook.",
  },
  {
    id: "privacy-3",
    category: "Privacy & Security",
    question: "Can you use my child's photo for AI training or marketing?",
    answer:
      "No. Photos are used only to generate your child's character and storybook. We never use them for AI model training, advertising or any other purpose.",
  },

  // Turnaround Time
  {
    id: "turnaround-1",
    category: "Turnaround Time",
    question: "How long does it take to create my storybook?",
    answer:
      "Your free character preview and personalized story are usually ready in a few minutes. After you approve the story and complete payment, your illustrated, narrated storybook video is typically ready within 5–15 minutes, depending on demand. Your storybook page updates as each scene finishes.",
  },
  {
    id: "turnaround-2",
    category: "Turnaround Time",
    question: "What if I don't like the preview or the story?",
    answer:
      "You see both before you pay. If the preview isn't right, you can retry it. If the story isn't what you hoped for, edit it or regenerate it. If you're still not happy, simply don't proceed to payment — you won't be charged.",
  },

  // Payments
  {
    id: "payment-1",
    category: "Payments",
    question: "How much does a storybook cost?",
    answer:
      "A complete storybook is $9.99 (USD), one time. That includes your child's animated character preview, the personalized story, the narrated storybook video and the high-resolution character artwork. There are no subscriptions or hidden fees.",
  },
  {
    id: "payment-2",
    category: "Payments",
    question: "What payment methods do you accept?",
    answer:
      "All major credit and debit cards (Visa, Mastercard, American Express) through Stripe. Payments are encrypted and handled entirely by Stripe — we never see or store your card details.",
  },
  {
    id: "payment-3",
    category: "Payments",
    question: "When am I charged?",
    answer:
      "Only when you complete checkout, after you've reviewed your free preview and approved your story. Nothing is charged before then. Because each storybook is made to order, all sales are final once you confirm payment — that's why we let you see the preview and story first.",
  },
  {
    id: "payment-4",
    category: "Payments",
    question: "Can I get a refund?",
    answer:
      "All sales are final after you confirm payment, because your storybook is generated just for your child. If something goes wrong — a scene fails or the video won't play — email us and we'll regenerate it or help you put it right.",
  },

  // Technical & Quality
  {
    id: "quality-1",
    category: "Technical & Quality",
    question: "What resolution is the storybook video and artwork?",
    answer:
      "The storybook is a Full HD (1920 × 1080) MP4 video with narration and background music, ready to watch on a phone, tablet, computer or TV. The animated character artwork is a high-resolution 1536 × 1024 PNG.",
  },
  {
    id: "quality-2",
    category: "Technical & Quality",
    question: "What photo works best?",
    answer:
      "A clear, well-lit, front-facing photo where your child's face is easy to see. Avoid sunglasses, hats and heavy shadows. A phone photo is fine — we resize it for you when you upload.",
  },
  {
    id: "quality-3",
    category: "Technical & Quality",
    question: "Can I use the storybook for commercial purposes?",
    answer:
      "Your storybook is for personal, family use. Commercial use, resale or redistribution isn't permitted. If you're interested in commercial licensing, contact us to discuss arrangements.",
  },

  // Account & Usage
  {
    id: "account-1",
    category: "Account & Usage",
    question: "Can I create more than one storybook?",
    answer:
      "Yes, as many as you like. Each storybook is $9.99 and can star a different child, use a different theme or a different storyteller voice. Your orders stay in your dashboard.",
  },
  {
    id: "account-2",
    category: "Account & Usage",
    question: "Do I need an account?",
    answer:
      "You can create a storybook as a guest — your order and its private page are saved in this browser under My Orders. Creating a free account lets you open your storybooks from any device and use the Share button.",
  },
  {
    id: "account-3",
    category: "Account & Usage",
    question: "How do I download my storybook?",
    answer:
      "Open your storybook page from your dashboard (or My Orders if you ordered as a guest) and use the download buttons there: the finished MP4 video and the high-resolution character artwork.",
  },
  {
    id: "account-4",
    category: "Account & Usage",
    question: "What if I have trouble downloading or playing my video?",
    answer:
      "Refresh the storybook page first — secure download links are generated fresh each time. If it still won't work, email help@kidzrstarz.com with your order number and we'll help you sort it out.",
  },

  // Support & Contact
  {
    id: "support-1",
    category: "Support & Contact",
    question: "How do I contact customer support?",
    answer:
      "Email help@kidzrstarz.com. We typically respond within 24 hours on business days. For urgent issues, add 'URGENT' to your subject line.",
  },
  {
    id: "support-2",
    category: "Support & Contact",
    question: "What if something goes wrong with my order?",
    answer:
      "Email us with your order number and we'll investigate — whether that means regenerating a scene, re-rendering your video or finding another solution.",
  },
];

/**
 * Get FAQs grouped by category
 */
export function getFAQsByCategory(): Record<string, FAQ[]> {
  const grouped: Record<string, FAQ[]> = {};
  faqs.forEach((faq) => {
    if (!grouped[faq.category]) {
      grouped[faq.category] = [];
    }
    grouped[faq.category].push(faq);
  });
  return grouped;
}

/**
 * Get unique categories in order
 */
export function getFAQCategories(): string[] {
  const categories = new Set<string>();
  faqs.forEach((faq) => categories.add(faq.category));
  return Array.from(categories);
}
