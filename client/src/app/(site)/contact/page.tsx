import type { Metadata } from "next";
import DocPage from "@/components/site/DocPage";
import ContactForm from "@/components/site/ContactForm";

export const metadata: Metadata = { title: "Contact · SaveFirst" };

// App-faithful: there are no public email addresses or Grievance Officer details to list, so the
// form is the one way in. Messages go to the feedback table through /api/feedback.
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
        <ContactForm />
      </section>
    </DocPage>
  );
}
