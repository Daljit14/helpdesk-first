/** The /account page: download your data. Needs no SQL. */
export const isAccountDataEnabled = () =>
  process.env.HELP_DESK_ACCOUNT_DATA_ENABLED === "true";

/** Self-service deletion. Needs `supabase/account-deletion.sql`. */
export const isAccountDeletionEnabled = () =>
  isAccountDataEnabled() &&
  process.env.HELP_DESK_ACCOUNT_DELETION_ENABLED === "true";
