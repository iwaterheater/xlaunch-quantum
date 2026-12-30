// One thread of the address search: it runs until it has a salt and posts it back. The page starts several and stops
// them all at the first answer.
import { makeSearcher, type MineJob } from "./keccak";

const scope = self as unknown as { onmessage: ((e: MessageEvent<MineJob>) => void) | null; postMessage: (msg: string) => void };

scope.onmessage = (e) => {
  const next = makeSearcher(e.data);
  let hit: string | null = null;
  while (!(hit = next(65536)));
  scope.postMessage(hit);
};
