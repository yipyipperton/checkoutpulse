import { handleScanRequest } from "../src/scan/handler.js";

export const maxDuration = 120;

export async function POST(request: Request): Promise<Response> {
  return handleScanRequest(request);
}

export async function GET(request: Request): Promise<Response> {
  return handleScanRequest(request);
}
