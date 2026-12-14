// Panel de reservas: la función vive en panel/api/superchat-webhook.ts (ver panel/README.md, «Un solo proyecto en Vercel»).
import { GET as get, POST as post } from "../../../../panel/api/superchat-webhook";
import { panelRoute } from "@/lib/panel-route";

export const GET = panelRoute(get);
export const POST = panelRoute(post);
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;
