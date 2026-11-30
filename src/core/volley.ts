/**
 * The popped count after each shot of a volley, ending exactly on `toPop`. Small facts (the dot board, both factors
 * up to 10) take one shot per ship. The base-10 board takes one shot per block, in the order it draws a row:
 * hundreds, then tens, then ones.
 */
export function volleyStops(a: number, b: number, toPop: number): number[] {
  const out: number[] = [];
  if (toPop <= 0) return out;
  if (a <= 10 && b <= 10) {
    for (let i = 1; i <= toPop; i++) out.push(i);
    return out;
  }
  const row: number[] = [];
  for (let i = 0; i < Math.floor(b / 100); i++) row.push(100);
  for (let i = 0; i < Math.floor((b % 100) / 10); i++) row.push(10);
  for (let i = 0; i < b % 10; i++) row.push(1);
  let acc = 0;
  for (let r = 0; r < a; r++) {
    for (const v of row) {
      acc += v;
      if (acc >= toPop) {
        out.push(toPop);
        return out;
      }
      out.push(acc);
    }
  }
  if (out[out.length - 1] !== toPop) out.push(toPop);
  return out;
}
