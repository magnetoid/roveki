import { getClient } from "@/db";
import { listMessages, type MessageView } from "@/lib/crm/activity";

export interface ProductCommunicationTarget {
  customerKey: string;
  name: string;
  email: string | null;
  phone: string | null;
  whatsapp: string | null;
  company: string | null;
}

export interface ProductCommunicationThread {
  customer: ProductCommunicationTarget;
  messages: MessageView[];
}

export async function getProductCommunicationThread(
  productId: number,
  customerKey: string,
): Promise<ProductCommunicationThread | null> {
  const client = getClient();
  const { rows } = await client.query<ProductCommunicationTarget>(
    `SELECT DISTINCT s.customer_key AS "customerKey",
            COALESCE(NULLIF(TRIM(COALESCE(cm.first_name,'') || ' ' || COALESCE(cm.last_name,'')), ''), cm.email, s.customer_key) AS name,
            cm.email,
            cc.phone,
            cp.whatsapp,
            cc.company
       FROM customer_product_stats s
       LEFT JOIN customer_metrics cm ON cm.customer_key = s.customer_key
       LEFT JOIN customer_contact cc ON cc.customer_key = s.customer_key
       LEFT JOIN customer_profile cp ON cp.customer_key = s.customer_key
      WHERE s.product_id = $1
        AND s.customer_key = $2
      LIMIT 1`,
    [productId, customerKey],
  );

  const customer = rows[0] ?? null;
  if (!customer) return null;

  const messages = await listMessages(customerKey);
  return { customer, messages };
}
