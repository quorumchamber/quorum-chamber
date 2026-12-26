/** Ready-made questions for the live model: a short label for the front page, the full question for the chamber. */
export const STARTERS = [
  { label: 'Count the r’s', q: 'How many r’s are in strawberry?' },
  { label: 'Center a div', q: 'How do I center a div in CSS?' },
  { label: 'What is Solana?', q: 'What is Solana, in two sentences?' },
  { label: 'A poem about six computers', q: 'Write a short poem about six computers finishing one sentence together.' },
];

/** A page of the book the model reads out loud (public/carol.txt, in the public domain) and a question about it: about 600 tokens. */
export const aboutPage = (book: string) => {
  const from = book.indexOf('Oh! But he was a tight-fisted'), page = book.slice(from, from + 2350);
  return `Here is a page from a book.\n\n${page.slice(0, page.lastIndexOf('.') + 1)}\n\nWhat kind of person is Scrooge? Answer in two sentences.`;
};
