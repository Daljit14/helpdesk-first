import { cookies } from "next/headers";
import { createServerAuthClient } from "@/lib/backend/auth";
import { createUserClient } from "@/lib/backend/data";
import { storage } from "@/lib/backend/storage";

/** Acts as the signed-in user; row level security applies to every query. */
export async function createClient() {
  const auth = createServerAuthClient(await cookies());
  const data = createUserClient(await auth.accessToken());
  return {
    from: data.from.bind(data) as typeof data.from,
    rpc: data.rpc.bind(data) as typeof data.rpc,
    auth,
    storage,
  };
}
