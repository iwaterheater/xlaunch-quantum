import { BRAND } from "@/config/brand";
import { shortAddr, shortDate } from "@/lib/format";
import type { T } from "@/lib/i18n";
import type { Check, Step, StepId } from "@/lib/pq/check";

// What each step of a check found, in words.

/** What a step is about, while it is still to come. */
export const stepName = (t: T, id: StepId): string =>
  ({
    factory: t("Who launched it"),
    file: t("Its file"),
    signature: t("{brand}'s signature", { brand: BRAND }),
    network: t("X Layer's own opinion"),
    key: t("Whose key it is"),
    creator: t("The creator's own key"),
    vault: t("Where the creator's fees go"),
  })[id];

export function stepWords(t: T, id: StepId, s: Step, c: Check): { title: string; text: string } {
  const brand = BRAND;
  const key = `${id}:${s.why}`;
  switch (key) {
    case "factory:v3":
      return { title: t("Launched on {brand}", { brand }), text: t("The launch contract on X Layer lists this token.") };
    case "factory:tax":
      return { title: t("Launched on {brand}", { brand }), text: t("The launch contract for dividend tokens on X Layer lists it.") };
    case "factory:retired":
      return { title: t("Launched on {brand}", { brand }), text: t("The first launch contract, closed by now, lists this token.") };
    case "factory:foreign":
      return { title: t("Not launched on {brand}", { brand }), text: t("None of our launch contracts knows this token. If it says it comes from {brand}, it does not.", { brand }) };
    case "factory:empty":
      return { title: t("Nothing there"), text: t("There is no contract at this address on X Layer.") };
    case "file:hash":
      return { title: t("Its file is the original"), text: t("The contract names the file by the file's own hash, and the hash fits.") };
    case "file:inline":
      return { title: t("Its file is on the chain"), text: t("Name, image and links are written into the contract itself.") };
    case "file:mismatch":
      return { title: t("Its file was swapped"), text: t("What we got is not the file the contract names.") };
    case "file:link":
    case "file:unhashed":
      return { title: t("Its file can't be checked"), text: t("The link in the contract doesn't name a file by its hash.") };
    case "signature:fits":
      return { title: t("{brand}'s signature fits", { brand }), text: t("Worked out here in your browser, letter by letter over the text on this page.") };
    case "signature:broken":
      return { title: t("The signature doesn't fit"), text: t("It was made for another token, or this one's details were changed afterwards.") };
    case "signature:unreadable":
      return { title: t("The signature can't be read"), text: t("The file has something in the signature's place that is not a signature.") };
    case "signature:none":
      return { title: t("No quantum signature"), text: t("It was launched before {brand} began to sign, or past this site.", { brand }) };
    case "network:fits":
      return { title: t("X Layer agrees"), text: t("The verifier built into the network gives the same answer.") };
    case "network:broken":
      return { title: t("X Layer says no"), text: t("The verifier built into the network finds that the signature doesn't fit.") };
    case "network:silent":
      return { title: t("X Layer didn't answer"), text: t("The network's verifier is out of reach right now. The answer from your browser stands.") };
    case "key:listed":
      return { title: t("The key is {brand}'s", { brand }), text: c.keySince ? t("{key}, signing launches since {date}.", { key: shortAddr(c.platformKey!), date: shortDate(c.keySince) }) : shortAddr(c.platformKey!) };
    case "key:registry":
      return { title: t("The key is {brand}'s", { brand }), text: t("{key} is in {brand}'s registry on X Layer.", { key: shortAddr(c.platformKey!), brand }) };
    case "key:stranger":
      return { title: t("A stranger's key"), text: t("The signature holds, but the key isn't {brand}'s: someone signed this themselves.", { brand }) };
    case "creator:named":
      return { title: t("The creator signed too"), text: t("With the quantum key their wallet had named by then: {key}.", { key: shortAddr(c.creatorKey!) }) };
    case "creator:missing":
      return { title: t("The creator's key is missing"), text: t("Their wallet has a quantum key, but this launch isn't signed with it. Someone else may have had the wallet: ask the creator before you buy.") };
    case "creator:other":
      return { title: t("Not the creator's key"), text: t("Signed with another key than the one the creator's wallet had named. Ask the creator before you buy.") };
    case "creator:broken":
      return { title: t("The creator's signature doesn't fit"), text: t("It was made for another text than this token's.") };
    case "creator:unnamed":
      return { title: t("Signed with a personal key"), text: t("The creator's wallet hadn't named this key by then: {key}.", { key: shortAddr(c.creatorKey!) }) };
    case "creator:silent":
      return { title: t("The creator's key wasn't looked up"), text: t("Which key their wallet has named is out of reach right now.") };
    case "creator:none":
      return { title: t("The creator has no quantum key"), text: t("That is fine: {brand}'s signature covers the launch either way.", { brand }) };
    case "vault:fees":
      return { title: t("The fees go to the creator's vault"), text: t("{a} was made for the key that signed, both signatures name it, and the locker pays it right now.", { a: shortAddr(c.block!.vault!, 8, 6) }) };
    case "vault:moved":
      return { title: t("The fees no longer go to the vault"), text: t("The launch was signed with {a}, but the locker now pays {b}.", { a: shortAddr(c.block!.vault!), b: c.feesTo ? shortAddr(c.feesTo) : "—" }) };
    case "vault:stranger":
      return { title: t("Not the creator's vault"), text: t("The vault the launch names was not made for the key that signed it.") };
  }
  return { title: stepName(t, id), text: "" };
}

export type Mood = "good" | "plain" | "warn" | "bad";

/** The verdict in a few words, and how to take it. */
export function verdictWords(t: T, c: Check): { mood: Mood; title: string; text: string } {
  const brand = BRAND;
  const name = c.symbol ? c.symbol : shortAddr(c.token);
  switch (c.verdict) {
    case "genuine":
      return c.steps.creator?.state === "bad"
        ? { mood: "warn", title: t("Genuine launch, but not by the creator's key"), text: t("{name} was launched on {brand} and nothing about it was changed. Who launched it is the question.", { name, brand }) }
        : c.steps.vault?.state === "bad"
          ? { mood: "warn", title: t("Genuine, but the fees moved"), text: t("{name} was launched on {brand} as a Quantum Launch, and nothing about it was changed. Its creator's fees no longer go to the vault.", { name, brand }) }
          : c.steps.vault
            ? { mood: "good", title: t("Genuine Quantum Launch"), text: t("{name} was launched on {brand}, signed by its creator's own key, and that key's vault gets the creator's fees.", { name, brand }) }
            : { mood: "good", title: t("Genuine"), text: t("{name} was launched on {brand}, and nothing about it was changed since.", { name, brand }) };
    case "unsigned":
      return { mood: "plain", title: t("Ours, but not signed"), text: t("{name} was launched on {brand}. It just carries no signature to check.", { name, brand }) };
    case "altered":
      return { mood: "bad", title: t("Don't trust it"), text: t("What {name} says about itself is not what was signed.", { name }) };
    default:
      return c.steps.factory?.why === "empty"
        ? { mood: "bad", title: t("No such token"), text: t("There is no contract at this address on X Layer. Check that you copied all of it.") }
        : { mood: "bad", title: t("Not an {brand} token", { brand }), text: t("It was not launched here, whatever its name or its page says.") };
  }
}
