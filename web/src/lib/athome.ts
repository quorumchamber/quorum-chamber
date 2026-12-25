// Running one of the GLM models on your own: the files people download for llama.cpp, what fits, and how fast it went for those who tried.
// Sizes are the sums of the files on Hugging Face, everything else is from the linked pages. Checked on 2026-12-25.
import type { RunModel } from './fits.ts';

export type File = { quant: string; gb: number; /** How often it picks the word the original would, 0 to 1, where its makers measured it. */ same?: number };
export type Speed = { machine: string; ran: string; rate: number; who: string; url: string };

/** Room for a conversation of 32,768 tokens on top of the file, as the makers of the GLM-5.4 files put it. GLM-5.2 keeps less. */
export const TALK_GB = 6;
/** The first build of llama.cpp with GLM-5.4 in it: pull request 35707, merged on December 24. */
export const FIRST_BUILD = 'b13685';

/** Where files with every expert in them start, for both models: 157 GB for GLM-5.4 by Baekpica, 153.5 GB for GLM-5.2 by sokann. */
export const FROM_GB = 150;

export const FILES: Record<RunModel['name'], { by: string; repo: string; files: File[] }> = {
  'GLM-5.4': { by: 'Xylolabs', repo: 'Xylolabs/GLM-5.4-GGUF', files: [
    { quant: 'IQ1_M', gb: 183.8, same: 0.865 },
    { quant: 'IQ2_S', gb: 232.9, same: 0.914 },
    { quant: 'IQ3_S', gb: 331.1, same: 0.95 },
    { quant: 'Q4_K_M', gb: 427.6, same: 0.963 },
  ] },
  'GLM-5.2': { by: 'Unsloth', repo: 'unsloth/GLM-5.2-GGUF', files: [
    { quant: 'UD-IQ1_S', gb: 216.7 },
    { quant: 'UD-IQ2_M', gb: 238.6 },
    { quant: 'UD-IQ3_XXS', gb: 281.7 },
    { quant: 'UD-Q3_K_XL', gb: 343.0 },
    { quant: 'UD-Q4_K_XL', gb: 467.3 },
  ] },
};

const SHARDIO = 'https://huggingface.co/shardiolabs/GLM-5.4-GGUF', BAEKPICA = 'https://huggingface.co/Baekpica/GLM-5.4-VQ-GGUF';
/** Fastest first. Where somebody gave a range, its low end. */
export const SPEEDS: Speed[] = [
  { machine: 'Two DGX Sparks, 128 GB each', ran: 'GLM-5.4 at 2.25 bits, with a draft model', rate: 27.1, who: 'cfkydev', url: 'https://huggingface.co/cfkydev/GLM-5.4-EXL3-2.25bpw-DGX-Spark' },
  { machine: 'Mac Studio, M3 Ultra, 256 GB', ran: 'GLM-5.2, a 1-bit file', rate: 21.6, who: 'Unsloth', url: 'https://huggingface.co/unsloth/GLM-5.2-GGUF/discussions/10' },
  { machine: 'Mac Studio, M3 Ultra', ran: 'GLM-5.4 at 4 bits, 427 GB in memory', rate: 10.8, who: 'Inferencer Labs', url: 'https://huggingface.co/inferencerlabs/GLM-5.4-MLX-Q4' },
  { machine: 'One DGX Spark, 128 GB', ran: 'GLM-5.4 at 1.5 bits, partly off its SSD', rate: 7.1, who: 'Baekpica', url: BAEKPICA },
  { machine: 'RTX 5090 and 384 GB of RAM', ran: 'GLM-5.2 at 3 bits', rate: 4.21, who: 'SlavikF', url: 'https://huggingface.co/unsloth/GLM-5.2-GGUF/discussions/14' },
  { machine: 'Graphics card with 32 GB', ran: 'GLM-5.4 at 1.9 bits, experts off an SSD', rate: 4, who: 'Shardio Labs', url: SHARDIO },
  { machine: 'Graphics card with 16 GB', ran: 'GLM-5.4 at 1.9 bits, experts off an SSD', rate: 2.65, who: 'Shardio Labs', url: SHARDIO },
  { machine: 'PC with 16 GB, no graphics card', ran: 'GLM-5.1, a 1-bit file off its SSD', rate: 0.05, who: 'snrj35', url: 'https://discuss.huggingface.co/t/i-ran-glm-5-1-754b-176gb-gguf-on-a-16gb-ram-apu-machine-heres-what-happened/176096' },
];
/** Seconds a token took on that last one. */
export const OFF_THE_DISK_SECS = 22.7;
/** GLM-5.4 with most of it on a fast SSD, by how much memory was next to it: the graphics cards by Shardio Labs, the last a DGX Spark by Baekpica. */
export const FROM_DISK = [
  { gb: 16, on: 'a 16 GB graphics card', rate: 2.65, who: 'Shardio Labs', url: SHARDIO },
  { gb: 24, on: 'a 24 GB graphics card', rate: 3.35, who: 'Shardio Labs', url: SHARDIO },
  { gb: 32, on: 'a 32 GB graphics card', rate: 4, who: 'Shardio Labs', url: SHARDIO },
  { gb: 128, on: 'one 128 GB DGX Spark', rate: 7.1, who: 'Baekpica', url: BAEKPICA },
];
/** The biggest of those somebody with this much memory could match, or null below the smallest. */
export const fromDisk = (gb: number) => FROM_DISK.filter((x) => x.gb <= gb).at(-1) ?? null;

export const needs = (f: File) => f.gb + TALK_GB;
/** The biggest file that fits next to a conversation, or null when not even the smallest does. */
export const best = (model: RunModel['name'], gb: number) => FILES[model].files.filter((f) => needs(f) <= gb).at(-1) ?? null;
/** `-fitt`: what doesn't fit on the graphics card goes to main memory, and 4 GB stay free on each card. */
export const command = (model: RunModel['name'], f: File) => `llama-server -hf ${FILES[model].repo}:${f.quant} -c 32768 -fitt 4096 --jinja`;
