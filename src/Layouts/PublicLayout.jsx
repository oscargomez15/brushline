import React from "react";
import "../Styling/PublicButtons.css";
import { Outlet } from "react-router-dom";
import { Navigation } from "../Components/Navigation";
import { Footer } from "../Components/Footer";
import AssistantLauncher from "../Components/AssistantLauncher";
import AssistantModal from "../Components/AssistantModal";
import OpenAIPixel from "../Components/OpenAIPixel";
import GuidedEstimateHost from "../Components/GuidedEstimateHost";
import "../Styling/PublicPalette.css";
import "../Styling/PublicMobile.css";

export default function PublicLayout() {
  return (
    <div className="background-wrapper public-site">
      <OpenAIPixel />
      <a className="skip-link" href="#main-content">
        Skip to main content
      </a>
      <Navigation />
      <main id="main-content" className="public-with-nav" tabIndex="-1">
        <Outlet />
      </main>
      <Footer />
      <AssistantLauncher />
      <AssistantModal />
      <GuidedEstimateHost />
    </div>
  );
}
