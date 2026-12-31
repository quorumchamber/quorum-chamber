/** Every address Quorum uses on Solana mainnet, read off the chain on 2026-12-31. Only what does not change goes here: no counts. */
export type Address = { name: string; what: string; at: string };
export type Group = { title: string; note: string; rows: Address[] };

export const SEE = (at: string) => `https://solscan.io/account/${at}`;

export const ONCHAIN: Group[] = [
  {
    title: 'The program',
    note: 'One Solana program does all of it: seats, tabs and every payment.',
    rows: [
      { name: 'Program', what: 'The code every seat, tab and payment goes through. Its source is the program folder in our repository', at: 'GhCsXjfVD7nZdTnwYTYBMG2LpvATy7i6Ht1e5NVWr5jK' },
      { name: 'Program data', what: 'The bytes that are deployed. The dev wallet below is the only key that can replace them', at: 'HhDaYjSP354d5DqBnWgfd74WzR2roJGGkbt6Ct691Jxf' },
      { name: 'Settings', what: 'Settles in USDC at $0.002 per million expert calls, and 1,000 $QRM holds one seat', at: '8Sz4muSkti1mqZNm2EpND79Xw4ZYAhjz8aqSgfHSE9du' },
    ],
  },
  {
    title: 'The models',
    note: 'Each model is an account with its seat count and the hash every seat file is checked against. Neither can change after listing.',
    rows: [
      { name: 'GLM-5.2', what: '19,200 seats. Weights root 47ea548c…f51a', at: 'AEWGGVvcrz3WoTREn2bCWCZf8sph4qR7zbMZj8Ngckqg' },
      { name: 'GLM-4.7-Flash', what: '2,944 seats. Weights root 2062788c…24d2', at: '6q7XBa6rQA4GBJpFbp3koTGawghXh8htfGP9v6PriB1S' },
      { name: 'OLMoE 7B', what: '1,024 seats, and the model that answers on this site. Weights root 15d884bc…0842', at: 'ET2uKgUB3Y5LxBVP1srfh6z6HkpWazrq8PX4Ec6wNBeR' },
      { name: 'Test chamber', what: '80 seats on a small model we use to try the program. Weights root a61ccb06…7145', at: 'BZCYvVgMHg7WhqeuMNGTsx6M7nbY4RdLnT7nrfLxsxXM' },
    ],
  },
  {
    title: 'The money',
    note: 'Questions and seats are paid in USDC. Seats are held with $QRM.',
    rows: [
      { name: '$QRM', what: 'The network token. Holding it is what lets a machine take seats', at: '7V97mtgrdBbbU22zY2msogjCH7UZ9e2iKhzPSZuzwQRM' },
      { name: 'USDC', what: 'Circle\u2019s dollar on Solana, what every payment here is made in', at: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v' },
      { name: 'Paid answers, fee payer', what: 'Pays the network fee when someone buys an answer for a cent, so the buyer needs no SOL', at: '7NBsdtVDdPN9x1dME6iw8f7L9p9aAkpN54fyCAf5h5S9' },
      { name: 'Paid answers, receiver', what: 'Where the cent for a paid answer lands. Each one is listed on the paid answers page', at: 'EyH7uBEkPSqMUDonTKELuEWysVTivviNrv9xLyPTFv68' },
    ],
  },
  {
    title: 'Our own wallets',
    note: 'So you can tell what we did from what anyone else did. A node whose owner is not on this list belongs to someone else.',
    rows: [
      { name: 'Dev wallet', what: 'Upgrade key and settings admin. Owns our two nodes, and bought the paid answers marked as bought by us', at: 'EipvCxuWYftYKwAMe7bVpCiorNgUMhrZdPjee7BF3NC6' },
      { name: 'Our GLM-5.2 node', what: 'The node our dev wallet listed for GLM-5.2', at: '3Dw9AhPnva6H1Y2JMS7bVpbSca6KHBK92sS6nRwLUvZU' },
      { name: 'Our test node', what: 'The node our dev wallet listed for the test chamber', at: '633knKeZ8M7K3P4fWLbssG6iTzPXiZWH9VzrtspU8ojL' },
      { name: 'House wallet', what: 'Opened the tab that pays seat holders for answering the questions asked on this site', at: '2YgpMk93wHXpBtfB1dudq1iQ8DcUkfqMCTkQ88vqfWGc' },
      { name: 'House tab', what: 'The USDC those seat payments come out of', at: 'DJenS4wLcQGo1guRXPZquTJW1FsNHynFPztx1UozPhc4' },
      { name: 'Tab key', what: 'Signs each payment slip drawn on the house tab', at: 'GCqweE66akdj86R5QAjpLy1P54mKJ1XuPzqGouVeFArQ' },
      { name: 'Check wallet', what: 'Asks our own test questions', at: 'aSPk8SScXyGJ7kmned6u2QTSJdfq8y45frY64wFK8xB' },
      { name: 'Earlier dev wallet', what: 'Used before the launch, and empty now', at: 'GZiVuyPtHvsVq5wy3FjmVE9QQyMryX8svwPHnM7wrVSw' },
    ],
  },
];
