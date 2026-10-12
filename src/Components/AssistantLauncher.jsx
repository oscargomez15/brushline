import { Link, useLocation } from "react-router-dom";
import { Mic, Phone, CalendarDays } from "lucide-react";
import logo from "../Assets/logo/brushline-logo-white-letters.webp";
import "../Styling/AssistantLauncher.css";

const enabledRoutes = ["/", "/painting", "/drywall", "/cleaning", "/home-services"];

export default function AssistantLauncher() {
  const { pathname } = useLocation();
  const visible = enabledRoutes.includes(pathname) || pathname.startsWith("/service-area/");


  if (!visible) return null;
  return <><nav className="mobile-contact-bar" aria-label="Quick contact">
    <a href="tel:2397773713"><Phone size={18} aria-hidden="true" />Call now</a>
    <a className="mobile-estimate-action" href={pathname === "/" ? "#hero-estimate" : "#contact"}><CalendarDays size={18} aria-hidden="true" />Free estimate</a>
    <Link to="/assistant" aria-label="Talk to our AI assistant"><Mic size={18} aria-hidden="true" />Assistant</Link>
  </nav><aside className="assistant-launcher" aria-label="Brushline project assistant">
    <Link to="/assistant" className="assistant-launch-button" aria-label="Talk with the Brushline project assistant">
      <span className="assistant-launch-logo"><img src={logo} alt=""/></span>
      <span className="assistant-launch-copy"><strong>Free estimate</strong><small>Talk with our assistant</small></span>
      <Mic className="assistant-launch-mic"/>
    </Link>
  </aside></>;
}
