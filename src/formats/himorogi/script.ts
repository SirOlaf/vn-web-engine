import {ByteView} from '../../core/binary.js';

/** One script record: opcode, operands and, for some opcodes, a trailing string. */
export interface ScriptRecord {
  readonly offset: number;
  readonly opcode: number;
  /** The record from its opcode, without the string; operand offsets are relative to it. */
  readonly operands: ByteView;
  /** CP932 bytes, empty for opcodes without a string. */
  readonly text: Uint8Array;
  /** Offset of the following record. */
  readonly next: number;
}

/** Opcodes whose last operand byte is the length of the string. */
const LAST_BYTE = new Set([0x00, 0x02, 0x0f, 0x10, 0x12, 0x22, 0x27, 0x28, 0x3f, 0x9c, 0xae, 0xb4]);

/** Operand byte holding the string length, or -1 for opcodes without a string. */
function textLengthOffset(opcode: number, length: number): number {
  if (LAST_BYTE.has(opcode)) return length - 1;
  if (opcode === 0x1d) return 2;
  if (opcode === 0x25 || opcode === 0x2d) return 8;
  return -1;
}

/** Decodes the record at `offset`; throws a RangeError when it leaves the script. */
export function readScriptRecord(script: Uint8Array, offset: number): ScriptRecord {
  const view = new ByteView(script, {littleEndian: true});
  const opcode = view.u8(offset);
  const length = view.u8(offset + 1);
  if (length < 4) throw new Error(`Invalid script record at ${offset}`);
  const operands = view.sub(offset, length);
  const at = textLengthOffset(opcode, length);
  const text = view.range(offset + length, at < 0 ? 0 : operands.u8(at));
  return {offset, opcode, operands, text, next: offset + length + text.length};
}
