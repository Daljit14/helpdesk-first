import { saveAvatar } from "@/app/actions/profile";

/**
 * Browser client. The browser never talks to the database: the one thing it
 * needs, saving an avatar, goes through a server action.
 */
export function createClient() {
  return {
    auth: {
      updateUser: (input: { data: { avatar?: string | null } }) =>
        saveAvatar(input.data.avatar ?? null),
    },
  };
}
