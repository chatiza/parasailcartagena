// Panel de reservas: la función vive en panel/api/provider-sheet.ts (ver panel/README.md, «Un solo proyecto en Vercel»).
import { GET as get } from "../../../../panel/api/provider-sheet";
import { panelRoute } from "@/lib/panel-route";

export const GET = panelRoute(get);
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;
