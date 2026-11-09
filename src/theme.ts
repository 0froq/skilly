/**
 * LiG syntax roles (lig.froq.me) mapped onto the terminal's 16 ANSI colors.
 *
 * The palette is LiG's own dark variant, so a terminal already running LiG
 * renders these names with the exact theme colors. Only `action` has no ANSI
 * slot: LiG uses #e6964f, which sits between yellow and red.
 */
export const LIG = {
  accent: 'green',
  dim: 'blackBright',
  struct: 'green',
  ref: 'blue',
  type: 'blueBright',
  action: '#e6964f',
  strong: 'whiteBright',
} as const;
