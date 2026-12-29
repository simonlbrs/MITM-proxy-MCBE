/** Entier non signé de 64 bits au format variable du protocole Bedrock. */
export function encodeVarInt64(value: bigint): Buffer {
  const bytes: number[] = [];
  let rest = BigInt.asUintN(64, value);
  while (rest > 0x7fn) {
    bytes.push(Number(rest & 0x7fn) | 0x80);
    rest >>= 7n;
  }
  bytes.push(Number(rest));
  return Buffer.from(bytes);
}

/**
 * Valeur que la bibliothèque obtient en lisant cet entier dans un champ décrit sur 32 bits :
 * au-delà du 32e bit, son décalage repart de zéro et les bits se superposent.
 */
export function foldVarInt64(value: bigint): number {
  return encodeVarInt64(value).reduce((result, byte, i) => result | ((byte & 0x7f) << (7 * i)), 0);
}
