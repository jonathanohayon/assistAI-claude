// The approved publisher sentence (messages Footer.publisher), rendered with
// the publisher's Latin name as ONE left-to-right unit: <bdi dir="ltr">, kept
// on one line from 340 px up (VP 13/12: in a Hebrew line the name otherwise
// wraps mid-name, and a Latin run ending in « ). » is where bidi misplaces
// punctuation). Below 340 px it may wrap, so a 320-px screen never overflows.
//
// The message stays byte-for-byte the approved one (vox's notice reads the
// same key as plain text, so no markup tag goes into it): the name is found
// at render by a GENERIC pattern, a Latin run ending in a parenthesised part,
// so no name is ever written in code.

/** The sentence split around its Latin "Name (Trade name)" run; null when the pattern finds none. */
export function splitPublisherName(sentence: string): [before: string, name: string, after: string] | null {
  const m = /[A-Za-z][A-Za-z .'-]*\([^()]+\)/.exec(sentence);
  if (!m) return null;
  return [sentence.slice(0, m.index), m[0], sentence.slice(m.index + m[0].length)];
}

export function PublisherSentence({ sentence }: { sentence: string }) {
  const parts = splitPublisherName(sentence);
  if (!parts) return <>{sentence}</>;
  const [before, name, after] = parts;
  return (
    <>
      {before}
      <bdi dir="ltr" className="min-[340px]:whitespace-nowrap" data-publisher-name>
        {name}
      </bdi>
      {after}
    </>
  );
}
