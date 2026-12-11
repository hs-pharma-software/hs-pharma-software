import { handle } from "../../../server/api.ts";
import { runtime } from "../../../server/runtime.ts";

export const dynamic = "force-dynamic";

const serve = async (req: Request) => handle(req, await runtime());
export { serve as GET, serve as POST, serve as DELETE };
