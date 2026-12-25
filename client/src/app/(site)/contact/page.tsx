import type { Metadata } from "next";
import DocPage from "@/components/site/DocPage";
import ContactForm from "@/components/site/ContactForm";

export const metadata: Metadata = { title: "Contact · SaveFirst" };

export default function ContactPage() {
  return (
    <DocPage
      eyebrow="Contact and feedback"
      title={
        <>
          Tell us <em>anything.</em>
        </>
      }
      lede="Questions, bugs and ideas all reach a person. Signed in? Send feedback in the account menu works too."
      toc={[{ id: "c-form", title: "Send a message" }]}
    >
      <section
        id="c-form"
        className="scroll-mt-[88px] rounded-[24px] border border-line bg-tile p-[clamp(20px,4vw,32px)]"
      >
        <p className="mb-5 text-sm text-ink-2">
          For a privacy request or complaint, choose Privacy and keep the reference number. Leave out passwords, bank
          alerts and identity documents.
        </p>
        <ContactForm />
      </section>
    </DocPage>
  );
}
