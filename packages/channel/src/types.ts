export type CardItem = {
  title: string;
  benefit: string;
  eligibility: string[];
  deadline: string;
  source: string;
  checked: string;
};
export type Card = { kind: 'drop' | 'deadline' | 'roundup'; items: CardItem[]; demo: boolean };
export type Post = { card: Card; caption: string; links: string[] };
