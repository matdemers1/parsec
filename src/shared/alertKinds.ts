/** The things Parsec tells admins about (PARSEC-T-34.5). Each admin can turn any of them off for themselves. */
export const ADMIN_ALERT_KINDS = {
  signup: "Someone asks for an account",
  signin_help: "Someone can't sign in and asks for help",
  failed_signins: "Repeated failed sign-ins, or an account locked",
  new_admin: "Someone is given admin permissions",
  printer_token: "An API token that can run printers is made",
  printer_added: "A printer is added",
} as const;
export type AdminAlertKind = keyof typeof ADMIN_ALERT_KINDS;
