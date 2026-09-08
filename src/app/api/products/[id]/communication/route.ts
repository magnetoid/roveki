import { NextResponse } from "next/server";
import { z } from "zod";
import { requireUser } from "@/lib/session";
import { canSeeCommerce } from "@/lib/roles";
import { getRoleAccess } from "@/lib/settings";
import { getProductCommunicationThread } from "@/lib/analytics/product-communication";
import { guardPlugin } from "@/lib/plugins";
import { handleApiError } from "@/lib/net/api-error";

export const dynamic = "force-dynamic";

const querySchema = z.object({
  customerKey: z.string().trim().min(1),
});

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const off = await guardPlugin("commerce");
    if (off) return off;
    const user = await requireUser();
    if (!canSeeCommerce(user.role, await getRoleAccess())) {
      return NextResponse.json({ error: "forbidden" }, { status: 403 });
    }
    const productId = Number((await params).id);
    if (!Number.isInteger(productId)) {
      return NextResponse.json({ error: "Invalid product id." }, { status: 400 });
    }

    const url = new URL(req.url);
    const parsed = querySchema.safeParse({
      customerKey: url.searchParams.get("customerKey"),
    });
    if (!parsed.success) {
      return NextResponse.json({ error: "customerKey is required." }, { status: 400 });
    }

    const thread = await getProductCommunicationThread(productId, parsed.data.customerKey);
    if (!thread) {
      return NextResponse.json({ error: "Client communication thread not found." }, { status: 404 });
    }

    return NextResponse.json({
      customer: thread.customer,
      messages: thread.messages.map((message) => ({
        ...message,
        createdAt: message.createdAt ? message.createdAt.toISOString() : null,
      })),
    });
  } catch (err) {
    return handleApiError(err, {
      tag: "[product.communication] failed:",
      message: "Failed to load client communication.",
    });
  }
}
