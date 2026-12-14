// Panel de reservas: la función vive en panel/api/wompi-webhook.ts (ver panel/README.md, «Un solo proyecto en Vercel»).
import { POST as post } from "../../../../panel/api/wompi-webhook";
import { panelRoute } from "@/lib/panel-route";

export const POST = panelRoute(post);
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;
