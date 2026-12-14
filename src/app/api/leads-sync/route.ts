// Panel de reservas: la función vive en panel/api/leads-sync.ts (ver panel/README.md, «Un solo proyecto en Vercel»).
import { GET as get } from "../../../../panel/api/leads-sync";
import { panelRoute } from "@/lib/panel-route";

export const GET = panelRoute(get);
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;
