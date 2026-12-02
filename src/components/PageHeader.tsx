// A page's own header, above its panels: the title, an optional line under it, and actions on the right.
// (The frame's 48 px strip with the page name and the theme switch is the window frame's, ticket 04.)
//
// The page name is shown once (ticket 15): while a page's own title is on screen the strip leaves its name
// out, and it fades the name in once the title has scrolled away. Home has no title of its own (its heading
// is the greeting), so its strip always shows "Home", and so does Setup ("Setup": its heading says something else). A
// page whose own title repeats its name, but isn't a PageHeader, would use usePageTitleRef on that heading.
import { createContext, useContext, useLayoutEffect, useRef, type ReactNode, type RefObject } from "react";

/** Set by the window frame: told whether the page's own title is on screen. */
export const PageTitleReport = createContext<(onScreen: boolean) => void>(() => {});

/** A ref for a page's own title. While the element is on screen inside the scrolling page, the window frame's
 *  strip leaves the page name out. */
export function usePageTitleRef<T extends HTMLElement>(): RefObject<T | null> {
  const report = useContext(PageTitleReport);
  const ref = useRef<T>(null);
  // A layout effect, so a page that opens with its title on screen never paints its name in the strip too.
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    report(true);
    if (typeof IntersectionObserver === "undefined") return () => report(false);
    const io = new IntersectionObserver(([e]) => report(e.isIntersecting), { root: el.closest(".main-scroll") });
    io.observe(el);
    return () => {
      io.disconnect();
      report(false);
    };
  }, [report]);
  return ref;
}

export interface PageHeaderProps {
  title: ReactNode;
  description?: ReactNode;
  /** Buttons, a search box or a note on the right. */
  actions?: ReactNode;
  className?: string;
}

export function PageHeader({ title, description, actions, className = "" }: PageHeaderProps) {
  const titleRef = usePageTitleRef<HTMLHeadingElement>();
  return (
    <header className={`page-header ${className}`}>
      <div className="page-header__text">
        <h1 className="page-header__title" ref={titleRef}>
          {title}
        </h1>
        {description && <p className="page-header__desc">{description}</p>}
      </div>
      {actions && <div className="page-header__actions">{actions}</div>}
    </header>
  );
}
