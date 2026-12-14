// Panel de reservas: la función vive en panel/api/checkout.ts (ver panel/README.md, «Un solo proyecto en Vercel»).
import { POST as post } from "../../../../panel/api/checkout";
import { panelRoute } from "@/lib/panel-route";

export const POST = panelRoute(post);
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;
