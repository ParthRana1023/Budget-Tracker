// The site's doc pages, in nav and footer order (design handoff v11, Site Nav / Site Footer).
export const DOC_GROUPS: Array<[group: string, links: Array<[href: string, label: string]>]> = [
  [
    "Product",
    [
      ["/about", "About"],
      ["/whats-new", "What’s new"],
      ["/faq", "FAQ"],
      ["/help", "Help"],
      ["/contact", "Contact"],
    ],
  ],
  [
    "Legal",
    [
      ["/privacy", "Privacy policy"],
      ["/terms", "Terms of service"],
      ["/cookies", "Cookies & storage"],
      ["/security", "Security"],
    ],
  ],
];

/** Paths a signed-out visitor may open (see utils/supabase/middleware.ts). */
export const DOC_PATHS = DOC_GROUPS.flatMap(([, links]) => links.map(([href]) => href));
