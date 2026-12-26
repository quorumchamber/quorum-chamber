// A model that is asked for a token's address and was never given one writes something that looks right. Somebody could send
// money to it. So an address the model wasn't given is never written out: it stops partway, where no wallet will take it.
const FROM = 24;
const like = (run: string) => run.length >= FROM && (/^0x[0-9a-f]+$/i.test(run) || /^bc1[a-z0-9]+$/.test(run)
  || (/^[1-9A-HJ-NP-Za-km-z]+$/.test(run) && [/[1-9]/g, /[A-Z]/g, /[a-z]/g].every((kind) => (run.match(kind)?.length ?? 0) >= 2)));

/** Passes an answer through piece by piece. `given`: everything the model was told, which it may repeat as it is. */
export function noMadeUp(given: () => string): (text: string) => string {
  let run = '', cut = false, told: string | null = null;
  return (text) => {
    let out = '';
    for (const ch of text) {
      if (!/[A-Za-z0-9]/.test(ch)) { run = ''; cut = false; out += ch; continue; }
      run += ch;
      if (cut) continue;
      cut = like(run) && !(told ??= given()).includes(run);
      out += cut ? '…' : ch;
    }
    return out;
  };
}
