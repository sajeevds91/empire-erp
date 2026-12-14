import Link from "next/link";
import Script from "next/script";
import { notFound } from "next/navigation";
import { getDb } from "@/db/client";
import { BrandLogo } from "@/app/_ui/nav";
import { pendingCopy } from "@/domain/screening";
import { getApplicationByToken } from "@/services/applications";

export const dynamic = "force-dynamic";
export const metadata = { title: "Your application", robots: { index: false } };

/**
 * The applicant's own page, reached by the secret in its link. A held
 * (screened) application renders exactly like a pending one: same copy, same
 * assistant, same status code.
 */
export default async function ApplicationPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const a = await getApplicationByToken(await getDb(), token);
  if (!a) notFound();
  const status = a.status === "held" ? "pending" : a.status;
  const copy = pendingCopy(status);
  const agentId = process.env.ELEVENLABS_APPLICANT_AGENT_ID;
  const vars = JSON.stringify({ application_token: token, applicant_company: a.company, applicant_name: a.contact });
  return (
    <main className="portal">
      <header className="row" style={{ gap: 12, marginBottom: 24 }}>
        <BrandLogo width={96} />
        <div>
          <strong>Empire Kenya</strong>
          <p className="muted" style={{ margin: 0 }}>
            {a.company}
          </p>
        </div>
      </header>
      <section className="panel" style={{ maxWidth: 680 }}>
        <h1 style={{ marginTop: 0 }}>{copy.title}</h1>
        <p>{copy.body}</p>
        {status === "approved" && (
          <p>
            <Link href="/portal/login">Sign in to the customer portal</Link>
          </p>
        )}
        {status === "pending" &&
          (agentId ? (
            <>
              <div
                dangerouslySetInnerHTML={{
                  __html: `<elevenlabs-convai agent-id="${agentId.replace(/[^\w-]/g, "")}" dynamic-variables='${vars.replace(/&/g, "&amp;").replace(/'/g, "&#39;").replace(/</g, "\\u003c")}'></elevenlabs-convai>`,
                }}
              />
              <Script src="https://unpkg.com/@elevenlabs/convai-widget-embed" strategy="afterInteractive" />
            </>
          ) : (
            <p className="muted">Keep this page&apos;s link: it shows your application&apos;s progress.</p>
          ))}
      </section>
    </main>
  );
}
