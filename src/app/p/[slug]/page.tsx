import { notFound } from "next/navigation";
import { after } from "next/server";
import type { Metadata } from "next";
import { isPluginEnabled } from "@/lib/plugins";
import { getPublishedBySlug, incrementView } from "@/lib/landing/store";
import { storeEvent } from "@/lib/crm/tracking";
import { getTurnstileConfig, publicBaseUrl } from "@/lib/settings";
import { LANDING_RUNTIME } from "@/lib/landing/runtime";
import { rewriteBlobAssetUrls } from "@/lib/landing/asset-proxy";

export const dynamic = "force-dynamic";

/** Published content is staff-authored HTML/CSS (same trust boundary as a
 * campaign email body); the page is public (proxy allow-lists /p/). */
export async function generateMetadata(props: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const { slug } = await props.params;
  if (!(await isPluginEnabled("landing-pages"))) return { title: "Not found" };
  const page = await getPublishedBySlug(decodeURIComponent(slug));
  if (!page) return { title: "Not found", robots: { index: false } };
  const seo = page.seo ?? {};
  return {
    title: seo.title || page.name,
    description: seo.description,
    robots: { index: true },
    openGraph: {
      title: seo.title || page.name,
      description: seo.description,
      images: seo.ogImage ? [seo.ogImage] : undefined,
    },
  };
}

export default async function PublicLandingPage(props: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  if (!(await isPluginEnabled("landing-pages"))) notFound();
  const { slug } = await props.params;
  const page = await getPublishedBySlug(decodeURIComponent(slug));
  if (!page) notFound();

  const sp = await props.searchParams;
  const utm: Record<string, string> = {};
  for (const k of ["utm_source", "utm_medium", "utm_campaign", "utm_term", "utm_content"]) {
    const v = sp[k];
    if (typeof v === "string") utm[k] = v;
  }
  const turnstile = await getTurnstileConfig();
  const formEnabled = page.form?.enabled !== false;

  // Count the view + record a website event without blocking the response.
  after(async () => {
    try {
      await incrementView(page.id);
      await storeEvent({ type: "landing_view", url: `/p/${page.slug}`, name: page.name, meta: { pageId: page.id, utm } });
    } catch (err) {
      console.error("[landing] view record failed:", err);
    }
  });

  // Post form submissions to the brand/asset domain when configured (Settings →
  // Domain), so the landing page's form endpoint lives on the white-label host
  // rather than whichever origin served the page (gap #19). Relative fallback.
  const base = await publicBaseUrl();
  const submitUrl = base ? `${base}/api/public/landing/submit` : "/api/public/landing/submit";
  const bootstrap = `window.__rovekiLanding=${JSON.stringify({ pageId: page.id, submitUrl })};`;

  return (
    <>
      {/* Serve-time white-label rewrite: pages published before the asset proxy
          carry absolute Blob-CDN image URLs — swap them for the relative
          proxied path so existing pages heal with zero migration (#19). */}
      {page.css ? <style dangerouslySetInnerHTML={{ __html: rewriteBlobAssetUrls(page.css) }} /> : null}
      <div dangerouslySetInnerHTML={{ __html: rewriteBlobAssetUrls(page.html) }} />
      <script dangerouslySetInnerHTML={{ __html: bootstrap }} />
      {formEnabled && turnstile.configured && turnstile.siteKey ? (
        <>
          {/* Cloudflare renders the widget into any .cf-turnstile inside the form */}
          <script src="https://challenges.cloudflare.com/turnstile/v0/api.js" async defer />
          <script
            dangerouslySetInnerHTML={{
              __html: `document.addEventListener('DOMContentLoaded',function(){document.querySelectorAll('form[data-roveki-lead-form]').forEach(function(f){if(f.querySelector('.cf-turnstile'))return;var d=document.createElement('div');d.className='cf-turnstile';d.setAttribute('data-sitekey',${JSON.stringify(turnstile.siteKey)});var b=f.querySelector('[type=submit],button');f.insertBefore(d,b);});});`,
            }}
          />
        </>
      ) : null}
      <script dangerouslySetInnerHTML={{ __html: LANDING_RUNTIME }} />
    </>
  );
}
