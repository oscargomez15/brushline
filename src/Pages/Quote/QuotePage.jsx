import { quoteExpiration } from "../../utils/quoteExpiration";
import { depositCharge } from "../../utils/depositFees";
import CrmModal from "../../Components/CrmModal";
import { showNotice } from "../../Components/CrmDialog";
import React, {useRef, useState, useEffect, useCallback } from "react";
import { useLocation, useParams } from "react-router-dom";
import "../../Styling/QuotePage.css";
import SignatureCanvas from "react-signature-canvas";
import netlifyIdentity from "netlify-identity-widget";
import { getQuoteNumber } from "../../utils/quoteNumber";
import PdfPrintPreview from "../../Components/PdfPrintPreview";
import { downloadPdfBlob, fetchPdf } from "../../utils/pdfBrowser";

const fmtMoney = (n) =>
  new Intl.NumberFormat(undefined, { style: "currency", currency: "USD" }).format(n || 0);

const FEATURES_BY_KEY = {
  walls_only: [
    { label: "Interior Walls", included: true },
    { label: "Ceilings", included: false },
    { label: "Baseboards", included: false },
    { label: "Doors", included: false },
  ],
  walls_ceilings: [
    { label: "Interior Walls", included: true },
    { label: "Ceilings", included: true },
    { label: "Baseboards", included: false },
    { label: "Doors", included: false },
  ],
  full: [
    { label: "Interior Walls", included: true },
    { label: "Ceilings", included: true },
    { label: "Baseboards", included: true },
    { label: "Doors", included: true },
  ],
};


const PAINT_PRODUCTS = {
  promar200: {
    key: "promar200",
    name: "Promar 200",
    pricePerGallon: 31.95,
    image: "/images/promar-200-interior.jpg",
  },
  cashmere: {
    key: "cashmere",
    name: "Cashmere",
    pricePerGallon: 38.95,
    image: "/images/cashmere-interior.jpg",
  },
  superpaint: {
    key: "superpaint",
    name: "SuperPaint",
    pricePerGallon: 46.95,
    image: "/images/super-paint-interior.jpg",
  },
  duration: {
    key: "duration",
    name: "Duration",
    pricePerGallon: 57.95,
    image: "/paint-placeholders/duration.png",
  },
  emerald: {
    key: "emerald",
    name: "Emerald",
    pricePerGallon: 65.95,
    image: "/images/emerald-interior.jpg",
  },
  emerald_rain_refresh: {
    key: "emerald_rain_refresh",
    name: "Emerald Rain Refresh",
    pricePerGallon: 74.45,
    image: "/paint-placeholders/emerald-rain-refresh.png",
  },
};

const ALLOWED_PAINTS_BY_SHEEN = {
  satin: ["superpaint", "emerald"],
  eggshell: ["promar200", "cashmere", "emerald"],
  flat: ["promar200", "cashmere", "emerald"],
};

const DEFAULT_EXTERIOR_SCOPE_TITLE = "Complete Exterior Painting";

const DEFAULT_EXTERIOR_SCOPE_DESCRIPTION = `Includes preparation and two finish coats using the selected Sherwin-Williams paint line where required for proper coverage, uniform appearance, and long-term protection.

Areas to be painted are: exterior walls, ceilings, soffits, fascia, gutters, trim, garage doors (if applicable), front entry doors (if applicable), and side doors (if applicable).

Reasonable precautions will be taken to protect landscaping, fixtures, windows, and surrounding property during the project.`;


const EXTERIOR_PAINT_OPTIONS = [
  {
    key: "superpaint",
    label: "Super Paint",
    pricePerGallon: 45.99,
    image: "/images/superpaint-ext.jpg",
  },
  {
    key: "duration",
    label: "Duration",
    pricePerGallon: 51.95,
    image: "/images/duration-ext.jpg",
  },
  {
    key: "emerald",
    label: "Emerald",
    pricePerGallon: 66.95,
    image: "/images/emerald-ext.jpg",
  },
  {
    key: "emerald_rain_refresh",
    label: "Emerald Rain Refresh",
    pricePerGallon: 75.45,
    image: "/images/emerald-rain-ext.jpg",
  },
];

function titleCase(value) {
  if (!value) return "";
  return value.charAt(0).toUpperCase() + value.slice(1);
}


function useQuery() {
  return new URLSearchParams(useLocation().search);
}

export default function QuotePage() {
  const { id } = useParams();
  const query = useQuery();
  const t = query.get("t"); 

  const [quote, setQuote] = useState(null);
  const [printPreviewUrl, setPrintPreviewUrl] = useState("");
  const [preparingPrint, setPreparingPrint] = useState(false);
  const [err, setErr] = useState("");
  const [prepOpen, setPrepOpen] = useState(false);
  const [sigOpen, setSigOpen] = useState(false);
  const [typedName, setTypedName] = useState("");
  const sigRef = useRef(null);
  const [approving, setApproving] = useState(false);
  const [selectingPackage, setSelectingPackage] = useState(false);
  const [togglingLineIndex, setTogglingLineIndex] = useState(null);
  const [startingDeposit, setStartingDeposit] = useState(false);
  const [confirmingDeposit, setConfirmingDeposit] = useState(false);
  const [paymentModalOpen, setPaymentModalOpen] = useState(false);
  const [photoPreview, setPhotoPreview] = useState(null);
  const isApproved = quote?.status === "approved";
  const [expirationClock, setExpirationClock] = useState(Date.now());
  useEffect(() => {
    const refresh = () => setExpirationClock(Date.now());
    const timer = setInterval(refresh, 15000);
    window.addEventListener("focus", refresh);
    return () => { clearInterval(timer); window.removeEventListener("focus", refresh); };
  }, []);
  const expiration = quoteExpiration(quote, expirationClock);

  const [excludedAddOns, setExcludedAddOns] = useState({});

  const getAddonIsExcluded = (item, index) => {
    return Boolean(excludedAddOns[index] || item.excluded);
  };

  const exterior = quote?.exterior || {};

  const [selectedExteriorPaint, setSelectedExteriorPaint] = useState(
    exterior.paintType || "superpaint"
  );

  const selectedPaint = EXTERIOR_PAINT_OPTIONS.find(
  (p) => p.key === selectedExteriorPaint
  );

  const originalPaintCost = Number(exterior.paintMaterialCost || 0);
  const gallons = Number(
    exterior.paintGallons ||
    exterior.totalGallons ||
    quote?.totalGallons ||
    0
  );
  const newPaintCost = gallons * Number(selectedPaint?.pricePerGallon || 0);

  const fixedPackages = quote?.scopePackages?.some(p => ['good', 'better', 'best'].includes(p.key));
  const paintPriceDifference = fixedPackages ? 0 : newPaintCost - originalPaintCost;
  const isExterior = quote?.jobType === "exterior";

  const exteriorAddOns = isExterior
    ? quote?.scopeItems?.flatMap((area) =>
        (area.extras || []).map((extra) => ({
          ...extra,
          areaName: area.areaName,
        }))
      ) || []
    : [];

  const excludedAddOnsTotal = exteriorAddOns.reduce((sum, item, index) => {
    return getAddonIsExcluded(item, index)
      ? sum + Number(item.price || 0)
      : sum;
  }, 0);

  const includedAddOnsTotal = exteriorAddOns.reduce((sum, item, index) => {
    return getAddonIsExcluded(item, index)
      ? sum
      : sum + Number(item.price || 0);
  }, 0);


const displayedGrandTotal = isApproved || fixedPackages
  ? Number(quote?.grandTotal || 0)
  : Number(quote?.grandTotal || 0) +
    paintPriceDifference -
    excludedAddOnsTotal;

  const customerName =
  quote?.clientName ||
  quote?.customer?.fullName ||
  `${quote?.customer?.firstName || ""} ${quote?.customer?.lastName || ""}`.trim();

  const signatureName =
  quote?.signature?.typedName ||
  customerName ||
  "Client";

const signatureUrl =
  quote?.signature?.key
    ? `/.netlify/functions/quote-signature?id=${encodeURIComponent(id)}${t ? `&t=${encodeURIComponent(t)}` : ""}`
    : "";

  const projectAddress =
  quote?.projectAddress ||
  quote?.customer?.address ||
  "";
    
  const handleToggleLineItem = async (lineIndex) => {
    try {
      setTogglingLineIndex(lineIndex);

      const res = await fetch("/.netlify/functions/toggle-quote-line-item", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id,
          t: t || "",
          lineIndex,
        }),
      });

      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data?.error || "Failed to update item");

      setQuote(data.quote);
    } catch (e) {
      showNotice(e.message);
    } finally {
      setTogglingLineIndex(null);
    }
  };

  const handleStartDeposit = async (method) => {
    try {
      setStartingDeposit(method);

      const res = await fetch("/.netlify/functions/create-deposit-checkout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id, t: t || "", method }),
      });

      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(
          data?.message ||
          data?.error ||
          "Failed to start deposit payment"
        );
      }

      if (!data?.url) throw new Error("Missing Whop checkout URL");

      window.location.href = data.url;
    } catch (e) {
      showNotice(e.message);
      setStartingDeposit(false);
    }
  };

  const loadQuote = useCallback(async () => {
    const url = new URL("/.netlify/functions/get-quote", window.location.origin);
    url.searchParams.set("id", id);
    if (t) url.searchParams.set("t", t);

    const res = await fetch(url.toString());
    const data = await res.json();
    if (!res.ok) throw new Error(data?.error || "Failed to load quote");
    setQuote(data?.quote ?? data);
    setErr("");
  }, [id, t]);

  const handleApprove = async (signatureDataUrl, typedName) => {
    if (!quoteExpiration(quote).canApprove) {
      setExpirationClock(Date.now()); setSigOpen(false);
      showNotice("This quote is no longer available for approval. Please contact Brushline for an updated quote.", { title: "Quote unavailable" });
      return;
    }
    setApproving(true);

    const selectedExteriorPaintProduct = EXTERIOR_PAINT_OPTIONS.find(
      (p) => p.key === selectedExteriorPaint
    );

    try {
      const res = await fetch("/.netlify/functions/approve-quote", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id,
          t: t || "",
          signatureDataUrl,
          typedName,

          exteriorExcludedAddOns:
          quote?.jobType === "exterior"
            ? exteriorAddOns
                .map((item, index) =>
                  getAddonIsExcluded(item, index) ? index : null
                )
                .filter((v) => v !== null)
            : [],

          exteriorPaintSelection:
            quote?.jobType === "exterior"
              ? {
                  paintType: selectedExteriorPaint,
                  paintLabel: selectedExteriorPaintProduct?.label || "",
                  paintPricePerGallon:
                    selectedExteriorPaintProduct?.pricePerGallon || 0,
                  paintGallons: gallons,
                  paintMaterialCost: newPaintCost,
                  paintPriceDifference,
                  excludedAddOnsTotal,
                  updatedGrandTotal: displayedGrandTotal,
                }
              : null,
        }),
      });

      const data = await res.json();
      if (!res.ok) throw new Error(data?.error || "Failed to approve.");

      setQuote((q) => ({
        ...q,
        ...(data.quote || {}),
        status: "approved",
        approvedAt: data.approvedAt,
        signature: data.signature,
      }));

      setSigOpen(false);
      setTypedName("");
      sigRef.current?.clear?.();
    } catch (e) {
      showNotice(e.message);
    } finally {
      setApproving(false);
    }
  };
    
  const handleSelectPackage = async (packageKey) => {
    if (selectingPackage) return;
    setSelectingPackage(true);
    try {
      const jwt = !t ? await netlifyIdentity.currentUser()?.jwt() : null;
      const res = await fetch("/.netlify/functions/apply-package", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...(jwt ? {Authorization: `Bearer ${jwt}`} : {}) },
        body: JSON.stringify({ id, t: t || "", packageKey }),
      });

      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data?.error || "Failed to change scope");
      setQuote(data.quote);
    } catch (e) {
      showNotice(e.message);
    } finally {
      setSelectingPackage(false);
    }
  };

  const getPdfRequest = async () => {
      const url = new URL("/.netlify/functions/quote-pdf", window.location.origin);
      url.searchParams.set("id", id);
      url.searchParams.set("ts", Date.now().toString());
      if (t) url.searchParams.set("t", t);
      const headers = {};
      if (!t) {
        const user = netlifyIdentity.currentUser();
        const jwt = user ? await user.jwt() : null;
        if (!jwt) throw new Error("Please log in to access the PDF.");
        headers.Authorization = `Bearer ${jwt}`;
      }
      return { url: url.toString(), options: { headers } };
  };

  const handleDownloadPdf = async () => {
    try {
      const request = await getPdfRequest();
      const blob = await fetchPdf(request.url, request.options);
      downloadPdfBlob(blob, `Quote-${getQuoteNumber(quote || { id })}.pdf`);
    } catch (e) {
      showNotice(e.message);
    }
  };

  const handlePrintPreview = async () => {
    try {
      setPreparingPrint(true);
      const request = await getPdfRequest();
      const blob = await fetchPdf(request.url, request.options);
      if (printPreviewUrl) window.URL.revokeObjectURL(printPreviewUrl);
      setPrintPreviewUrl(window.URL.createObjectURL(blob));
    } catch (e) {
      showNotice(e.message);
    } finally {
      setPreparingPrint(false);
    }
  };

  const closePrintPreview = useCallback(() => {
    setPrintPreviewUrl((current) => {
      if (current) window.URL.revokeObjectURL(current);
      return "";
    });
  }, []);

    useEffect(() => {
    document.title = "Your Quote from Brushline Services";
  }, []);

  useEffect(() => {
    (async () => {
      try {
        await loadQuote();
      } catch (e) {
        setErr(e.message);
      }
    })();
  }, [loadQuote]);

  useEffect(() => {
  if (quote?.jobType === "exterior" && quote?.exterior?.paintType) {
    setSelectedExteriorPaint(quote.exterior.paintType);
  }
}, [quote?.jobType, quote?.exterior?.paintType]);

  const depositPaid =
  quote?.depositPaid === true || quote?.depositStatus === "paid";

  const depositProcessing = !depositPaid && quote?.depositStatus === "processing";
  // A Bank ACH payment that failed days later: tell the customer when they come back, and let them pay again.
  const lastDepositFailure = quote?.depositLastFailure;
  const bankPaymentFailed =
    !depositPaid && quote?.depositStatus === "failed" && lastDepositFailure?.method === "ach";
  const bankPaymentFailedText = `Your last bank payment didn't go through${
    lastDepositFailure?.reason === "Insufficient funds" ? " (insufficient funds)" : ""
  }. You can pay again.`;
  const quoteLoaded = Boolean(quote);
  const depositPaidRef = useRef(depositPaid);
  depositPaidRef.current = depositPaid;
  const depositReturnRef = useRef(false);

  // Back from Whop checkout (our ?deposit=return, plus the receipt_id=pay_… Whop's hosted checkout appends): ask the
  // server to re-check the payment with Whop every 3 s for up to 60 s, until it is paid or processing (the webhook may
  // also have recorded it meanwhile). The server verifies the payment with Whop; the URL is never trusted.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const returnedPayment = [params.get("payment"), params.get("payment_id"), params.get("receipt_id")].find(
      (v) => /^pay_[A-Za-z0-9]+$/.test(v || "")
    );
    if (params.get("deposit") !== "return" && !returnedPayment) return;
    if (!id || !quoteLoaded || depositReturnRef.current) return;
    depositReturnRef.current = true;

    const paymentId = returnedPayment || "";
    const clearReturnParams = () => {
      ["deposit", "payment", "payment_id", "receipt_id", "state_id", "status", "checkout_status"].forEach((key) => params.delete(key));
      const nextSearch = params.toString();
      window.history.replaceState({}, "", window.location.pathname + (nextSearch ? `?${nextSearch}` : ""));
    };

    if (depositPaidRef.current) {
      clearReturnParams();
      return;
    }

    let cancelled = false;
    setConfirmingDeposit(true);

    (async () => {
      const deadline = Date.now() + 60000;
      let settled = false;
      while (!cancelled && Date.now() < deadline) {
        try {
          const res = await fetch("/.netlify/functions/confirm-deposit-payment", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ id, t: t || "", paymentId }),
          });
          const data = await res.json().catch(() => ({}));
          if (data?.depositPaid || data?.depositStatus === "processing") {
            settled = true;
            break;
          }
          if (res.status === 400 || res.status === 404) break;
        } catch (e) {
          console.error("Deposit confirmation failed:", e);
        }
        await new Promise((resolve) => setTimeout(resolve, 3000));
      }
      if (cancelled) return;
      try {
        await loadQuote();
      } catch (e) {
        console.error("Quote reload failed:", e);
      }
      setConfirmingDeposit(false);
      clearReturnParams();
      if (!settled) {
        showNotice(
          "We haven't received confirmation of your deposit yet. If you completed the payment, this page will show it shortly, so please don't pay again."
        );
      }
    })();

    return () => {
      cancelled = true;
      depositReturnRef.current = false;
    };
  }, [id, t, quoteLoaded, loadQuote]);

  // Coming back to the page from Whop with the browser's back button: re-enable the payment buttons.
  useEffect(() => {
    const onPageShow = (e) => {
      if (e.persisted) setStartingDeposit(false);
    };
    window.addEventListener("pageshow", onPageShow);
    return () => window.removeEventListener("pageshow", onPageShow);
  }, []);

  useEffect(() => {
      // ✅ no token = admin/internal view = DO NOTHING
      if (!id || !t) return;

      fetch("/.netlify/functions/track-quote-view", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id, t }),
      }).catch((e) => console.error("track-quote-view failed", e));
    }, [id, t]);


  if (err) return <div className="quote-wrap"><div className="quote-card">Error: {err}</div></div>;
  if (!quote) return <div className="quote-wrap"><div className="quote-card">Loading…</div></div>;

const jobLabel =
  quote.jobType === "exterior"
    ? "Exterior Painting"
    : quote.jobType === "general_install"
      ? "General Install"
      : quote.jobType === "handyman"
      ? "Multiple Services"
      : quote.jobType === "drywall"
        ? "Drywall Installation / Repair"
      : "Interior Painting";
  const pkgs = Array.isArray(quote.scopePackages) ? quote.scopePackages : [];

  const pricing = quote?.estimatorData?.pricing || {};
  const isDetailedInteriorQuote =
    quote?.jobType === "interior" && Boolean(quote?.estimatorData);
  const isDetailedExteriorQuote =
    quote?.jobType === "exterior" &&
    Boolean(quote?.exterior) &&
    !quote?.lineItems?.length;
  const wallSheen = pricing.wallSheen || "eggshell";

  const allowedPaintKeys =
    ALLOWED_PAINTS_BY_SHEEN[wallSheen] || ALLOWED_PAINTS_BY_SHEEN.eggshell;

  const currentPaintKey =
    quote?.paintGrade ||
    quote?.materials?.paintGrade ||
    quote?.estimatorData?.paintGrade ||
    "promar200";

  const totalGallons =
    Number(quote?.materials?.totalGallons) ||
    Number(quote?.totalGallons) ||
    0;

  const materialsMarkupPct =
    Number(quote?.materials?.materialsMarkupPct) ||
    Number(pricing?.materialsMarkupPct) ||
    0;

const currentPaintProduct =
  PAINT_PRODUCTS[currentPaintKey] || PAINT_PRODUCTS[allowedPaintKeys[0]];

const paintOptions = allowedPaintKeys
  .map((key) => PAINT_PRODUCTS[key])
  .filter(Boolean)
  .map((product) => {
    const materialBase = totalGallons * product.pricePerGallon;
    const materialWithMarkup = materialBase * (1 + materialsMarkupPct / 100);

    const currentMaterialBase =
      totalGallons * currentPaintProduct.pricePerGallon;
    const currentMaterialWithMarkup =
      currentMaterialBase * (1 + materialsMarkupPct / 100);

    const diff = materialWithMarkup - currentMaterialWithMarkup;

    return {
      ...product,
      materialBase,
      materialWithMarkup,
      diff,
      isSelected: product.key === currentPaintKey,
    };
  });

  const deposit =
    Math.round((Number(displayedGrandTotal) || 0) * 0.4 * 100) / 100;
  const paintAdjustment = Number(quote.paintAdjustment) || 0;

  const effectiveCurrentKey =
    quote.selectedPackageKey && quote.selectedPackageKey !== "custom"
      ? quote.selectedPackageKey
      : null;

  // ✅ Never show a package card if it results in the same total (prevents identical upgrades)
    let showPkgs = pkgs;

    // Optional: if you want to hide "custom" if it ever appears
    showPkgs = showPkgs.filter((p) => p.key !== "custom");

    async function handleSelectPaint(productKey) {
      if (!quote) return;
      if (productKey === currentPaintKey) return;

      try {
        const res = await fetch("/.netlify/functions/apply-paint-grade", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            id: quote.id,
            paintGrade: productKey,
            t: t || "",
          }),
        });

        const data = await res.json().catch(() => ({}));

        console.log("apply-paint status:", res.status);
        console.log("apply-paint response:", data);

        if (!res.ok) {
          showNotice(data?.error || data?.message || "Unable to update paint selection.");
          return;
        }

        setQuote(data.quote || data);
      } catch (e) {
        console.error("apply-paint request failed:", e);
        showNotice(e.message || "Unable to update paint selection.");
      }
    }

    const closeSignatureModal = () => {
    setSigOpen(false);
    setTypedName("");
    sigRef.current?.clear?.();
  };

  const handleSubmitApproval = () => {
    const pad = sigRef.current;

    if (!pad) {
      showNotice("Signature pad is not ready yet.");
      return;
    }

    if (typeof pad.isEmpty === "function" && pad.isEmpty()) {
      showNotice("Please sign before submitting.");
      return;
    }

    if (!typedName.trim()) {
      showNotice("Please type your name.");
      return;
    }

    let signatureDataUrl = "";

    try {
      if (typeof pad.toDataURL === "function") {
        signatureDataUrl = pad.toDataURL("image/png");
      } else if (typeof pad.getCanvas === "function") {
        signatureDataUrl = pad.getCanvas().toDataURL("image/png");
      } else {
        throw new Error("Unable to capture signature.");
      }
    } catch (e) {
      console.error("Signature export failed:", e, pad);
      showNotice("Could not capture signature. Please try again.");
      return;
    }

    handleApprove(signatureDataUrl, typedName.trim());
  };

  const baseDeposit =
    quote.depositRequired ||
    Math.round((Number(displayedGrandTotal || 0) * 0.4) * 100) / 100;

  const cardCharge = depositCharge(baseDeposit, "card");
  const achCharge = depositCharge(baseDeposit, "ach");

  const preparationItems =
  quote.jobType === "exterior"
    ? [
        "Pressure wash walls, trim, soffits, fascia, gutters, and downspouts to remove dirt, mildew, and surface contaminants.",
        "Caulk windows, doors, and applicable joints using Sherwin-Williams 950A Acrylic Latex Sealant to improve weather protection and finish quality.",
        "Patch minor stucco cracks and imperfections using an elastomeric patching compound for a smoother, longer-lasting finish.",
        "Prime applicable surfaces using Sherwin-Williams Loxon Primer to promote adhesion and coating performance.",
      ]
    : [
        "Protect floors, furniture, and adjacent surfaces.",
        "Fill minor nail holes and surface imperfections.",
        "Caulk gaps where applicable.",
        "Light sanding of repaired areas for a smooth finish.",
        "Spot prime repaired areas where needed.",
        "Apply Sherwin Williams paint using the selected finish and sheen.",
      ];

  const exteriorBasePrice =
    displayedGrandTotal -
    includedAddOnsTotal;

    const exteriorScopeTitle =
      quote?.exteriorScope?.title || DEFAULT_EXTERIOR_SCOPE_TITLE;

    const exteriorScopeDescription =
      quote?.exteriorScope?.description || DEFAULT_EXTERIOR_SCOPE_DESCRIPTION;

    const exteriorAdditionalDetails =
      quote?.exteriorScope?.additionalDetails || "";

    const renderTextWithBreaks = (text = "") =>
      text.split("\n").map((line, index, arr) => (
        <React.Fragment key={index}>
          {line}
          {index < arr.length - 1 && <br />}
        </React.Fragment>
      ));

  return (
    <div className="quote-wrap">
      <div className="quote-shell">

        {/* HEADER in the style you showed (use your quote.css) */}
        <header className="quote-header">
          <div className="quote-header-left">
            <div className="quote-logo">
              <img src="/logo.png" alt="Your Company Logo" />
            </div>
            <div>
              <div className="quote-company">{quote.companyName}</div>
              <div className="quote-tagline">Painting and Home Improvement</div>
            </div>
          </div>

        <div className="quote-header-right">
          <div className="quote-header-actions">
            <button
              type="button"
              className="quote-action-btn"
              onClick={handlePrintPreview}
              disabled={preparingPrint}
              title="Print"
            >
              {preparingPrint ? "Preparing..." : "Print"}
            </button>

            <button type="button" className="quote-action-btn" onClick={handleDownloadPdf}>
              Download PDF
            </button>

            <div className={`quote-status-pill ${quote.status === "approved" ? "approved" : ""}`}>
              {isApproved ? "APPROVED" : expiration.expired ? "EXPIRED" : "AWAITING APPROVAL"}
            </div>
          </div>

          <div className="quote-title">{quote.documentType === "change_order" ? "Change Order" : "Proposal"}</div>
          {quote.parentQuoteId && <p>Additional work for approved quote #{quote.parentQuoteNumber}. Original approved total: {fmtMoney(quote.originalApprovedTotal)}. This addition: {fmtMoney(quote.grandTotal)}. Billed separately after approval.</p>}

          {quote.status === "approved" && quote.approvedAt ? (
            <div className="quote-approved-date">
              Approved {new Date(quote.approvedAt).toLocaleString()}
            </div>
          ) : null}
        </div>
        </header>

        <section className="quote-meta">
          <div className="quote-meta-item">
            <div className="quote-meta-label">PROPOSAL #</div>
            <div className="quote-meta-value">{getQuoteNumber(quote)}</div>
          </div>
          <div className="quote-meta-item">
            <div className="quote-meta-label">DATE</div>
            <div className="quote-meta-value">{new Date(quote.createdAt).toLocaleDateString()}</div>
          </div>
          <div className="quote-meta-item">
            <div className="quote-meta-label">{expiration.expired ? "EXPIRED ON" : "EXPIRES ON"}</div>
            <div className="quote-meta-value">{expiration.label}</div>
          </div>
          <div className="quote-meta-item">
            <div className="quote-meta-label">SERVICE</div>
            <div className="quote-meta-value">{jobLabel}</div>
          </div>
        </section>

        {expiration.expired && <div role="status" className="quote-expiration-notice"><strong>This quote expired on {expiration.label}.</strong> Approval is no longer available. Please contact Brushline for an updated quote.</div>}
        <section className="quote-body">
          <div className="quote-details">
            <div className="quote-detail-card">
              <div className="quote-detail-label">PREPARED FOR</div>
              <div className="quote-detail-value">{customerName}</div>
            </div>

            <div className="quote-detail-card">
              <div className="quote-detail-label">PROJECT LOCATION</div>
              <div className="quote-detail-value">{projectAddress}</div>
            </div>

            <div className="quote-detail-card">
              <div className="quote-detail-label">ESTIMATE TOTAL</div>
              <div className="quote-detail-value quote-total">{fmtMoney(displayedGrandTotal)}</div>
            </div>
          </div>

          {/* ✅ Handyman / Misc items (line items table) */}
          {Array.isArray(quote.lineItems) &&
          quote.lineItems.length > 0 && (
            <div className="quote-items">
              <div className="quote-items-title">Service Details</div>

              <div className="quote-items-table">

                {/* HEADER */}
                <div className="quote-items-row head">
                  <div>Service</div>
                  <div className="right">Price</div>
                </div>

                {/* ITEMS */}
                {quote.lineItems.map((item, i) => {
                  const isExcluded = !!item.excluded;

                  return (
                    <div
                      key={i}
                      className={`quote-items-row ${isExcluded ? "is-excluded" : ""}`}
                    >
                      <div className="desc">
                        <span className={isExcluded ? "quote-line-text excluded" : "quote-line-text"}>

                          {item.title ? (
                            <>
                              <strong>{item.title}</strong>

                              {item.description && (
                                <>
                              <span className="quote-line-description">
                                {renderTextWithBreaks(item.description)}
                              </span>
                                </>
                              )}
                            </>
                          ) : (
                            item.description
                          )}

                        </span>

                        {Array.isArray(item.photos) && item.photos.length > 0 && (
                          <div className="quote-line-photos">
                            {item.photos.map((photo, photoIndex) => (
                              <button
                                type="button"
                                className="quote-line-photo"
                                key={photo.id || photo.url || photoIndex}
                                onClick={() =>
                                  setPhotoPreview({
                                    url: photo.url,
                                    alt: photo.name || `${item.title || "Service item"} photo`,
                                  })
                                }
                              >
                                <img
                                  src={photo.url}
                                  alt={photo.name || `${item.title || "Service item"} reference ${photoIndex + 1}`}
                                />
                              </button>
                            ))}
                          </div>
                        )}
                      </div>

                      <div
                        className="right"
                        style={{
                          display: "flex",
                          gap: 10,
                          justifyContent: "flex-end",
                          alignItems: "center",
                        }}
                      >
                        <span className={isExcluded ? "quote-line-price excluded" : ""}>
                          {fmtMoney(item.price)}
                        </span>

                        {!fixedPackages && <button
                          type="button"
                          className={`quote-toggle-line-btn ${isExcluded ? "restore" : ""}`}
                          onClick={() => handleToggleLineItem(i)}
                          disabled={isApproved || togglingLineIndex === i}
                        >
                          {togglingLineIndex === i
                            ? "Updating..."
                            : isExcluded
                              ? "Restore"
                              : "Exclude"}
                        </button>}
                      </div>
                    </div>
                  );
                })}

                {/* TOTAL */}
                <div className="quote-items-row total">
                  <div>Total</div>
                  <div className="right">{fmtMoney(displayedGrandTotal)}</div>
                </div>

              </div>
            </div>
          )}

          {Array.isArray(quote.scopeItems) && quote.scopeItems.length > 0 ? (
            <div className="quote-scope">
  
            <div className="quote-scope-title">Scope of Work</div>
            <div className="quote-prep">
              <button
                type="button"
                className={`quote-prep-toggle ${prepOpen ? "is-open" : ""}`}
                onClick={() => setPrepOpen((v) => !v)}
                aria-expanded={prepOpen}
              >
                <div className="quote-prep-toggle-left">
                  <div className="quote-prep-kicker">Included Preparation</div>
                  <div className="quote-prep-title">Surface Preparation</div>
                </div>

                <span className="quote-prep-icon">{prepOpen ? "−" : "+"}</span>
              </button>

              {prepOpen && (
                <div className="quote-prep-body">
                  <div className="quote-prep-grid">
                    {preparationItems.map((item) => (
                      <div key={item} className="quote-prep-item">
                        <span className="quote-prep-check">✓</span>
                        <span>{item}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
            {quote.jobType === "interior" && (
            <div className="quote-scope-grid">
              {quote.scopeItems.map((area) => (
                <div key={area.areaId} className="scope-area">
                  <div className="scope-area-head">
                    <div className="scope-area-title">{area.areaName}</div>
                  </div>
                    
                  
                    <>
                      <div className="scope-section-label">Surfaces to be painted</div>

                      <div className="scope-chips">
                        {area.scope.map((item) => (
                          <span key={item} className="scope-chip">
                            {item}
                          </span>
                        ))}
                      </div>
                    </>
                  

                  {/* Extra work */}
                  {Array.isArray(area.extras) && area.extras.length > 0 && (
                    <div className="scope-extras">
                      <div className="scope-extras-title">Additional work</div>

                      <div className="scope-extras-list">
                        {area.extras.map((x, i) => (
                          <div key={`${x.label}-${i}`} className="scope-extra-row">
                            <span className="scope-extra-label">{x.label}</span>
                            <span className="scope-extra-price">{fmtMoney(x.price || 0)}</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              ))}
            </div>
            )}
            </div>
          ) : null}

          {!fixedPackages && isDetailedInteriorQuote && paintOptions.length > 0 && (
            <div className="paint-section">
              <div className="pkg-head">
                <div className="pkg-title">Select Your Paint Line</div>
                <div className="pkg-subtitle">
                  Wall sheen selected: <strong>{titleCase(wallSheen)}</strong>
                </div>
              </div>

              <div className="paint-grid">
                {paintOptions.map((product) => (
                  <button
                    key={product.key}
                    type="button"
                    className={`paint-card ${product.isSelected ? "is-selected" : ""}`}
                    onClick={() => handleSelectPaint(product.key)}
                  >
                    <div className="paint-card-image-wrap">
                      <img
                        src={product.image}
                        alt={product.name}
                        className="paint-card-image"
                        onError={(e) => {
                          e.currentTarget.style.display = "none";
                          e.currentTarget.parentElement.classList.add("is-placeholder");
                        }}
                      />
                      <div className="paint-card-placeholder">Product Image</div>
                    </div>

                    <div className="paint-card-body">
                      <div className="paint-card-name">{product.name}</div>
                      <div className="paint-card-meta">
                        {titleCase(wallSheen)} wall finish
                      </div>

                      <div className="paint-card-diff">
                        {product.isSelected ? (
                          <span className="paint-selected">Selected</span>
                        ) : product.diff > 0 ? (
                          <span>Upgrade: +{fmtMoney(product.diff)}</span>
                        ) : product.diff < 0 ? (
                          <span>Downgrade: -{fmtMoney(Math.abs(product.diff))}</span>
                        ) : (
                          <span>No price change</span>
                        )}
                      </div>
                    </div>
                  </button>
                ))}
              </div>
            </div>
          )}

          {quote.jobType === "exterior" && !quote.lineItems?.length && (
            <div className="quote-exterior-scope">
              <h3>Scope of Work</h3>
              <div className="quote-scope-line-items">
                <div className="quote-scope-line-item">
                  <div className="quote-scope-line-main">
                    <div className="quote-scope-line-title">{exteriorScopeTitle}</div>
                    <p>
                      {exteriorScopeDescription.split("\n").map((line, index) => (
                        <React.Fragment key={index}>
                          {line}
                          {index < exteriorScopeDescription.split("\n").length - 1 && (
                            <>
                              <br />
                            </>
                          )}
                        </React.Fragment>
                      ))}

                  {exteriorAdditionalDetails ? (
                    <>
                      <br />
                      <br />
                      <strong>Additional Details:</strong>
                      <br />
                      {exteriorAdditionalDetails.split("\n").map((line, index) => (
                        <React.Fragment key={index}>
                          {line}
                          {index < exteriorAdditionalDetails.split("\n").length - 1 && <br />}
                        </React.Fragment>
                      ))}
                    </>
                  ) : null}
                    </p>
                  </div>

                  <div className="quote-scope-line-price">
                    {fmtMoney(exteriorBasePrice)}
                  </div>
                </div>
              {exteriorAddOns.map((item, index) => {
              const isExcluded = getAddonIsExcluded(item, index);

              return (
                <div
                  key={`${item.label}-${index}`}
                  className={`quote-scope-line-item ${isExcluded ? "is-excluded" : ""}`}
                >
                  <div className="quote-scope-line-main">
                    <div className="quote-scope-line-title">{item.label}</div>
                    <p>
                      Additional work item included as part of this proposal.
                    </p>
                  </div>
                  <div className="quote-scope-line-actions">

                    <div className="quote-scope-line-price">
                      {isExcluded
                        ? "Excluded"
                        : fmtMoney(Number(item.price || 0))}
                    </div>

                    <button
                      type="button"
                      className="quote-scope-line-toggle"
                      hidden={fixedPackages}
                      disabled={isApproved || fixedPackages}
                      onClick={() => {
                        if (isApproved) return;

                        setExcludedAddOns((prev) => ({
                          ...prev,
                          [index]: !prev[index],
                        }));
                      }}
                    >
                      {isApproved
                        ? isExcluded
                          ? "Excluded"
                          : "Included"
                        : isExcluded
                          ? "Restore"
                          : "Remove"}
                    </button>

                  </div>
                </div>
              );
            })}
              </div>
            </div>
          )}

          {!fixedPackages && isDetailedExteriorQuote && (
            <section className={`paint-section ${isApproved ? "is-locked" : ""}`}>              <div className="pkg-head">
                <div className="pkg-title">Select Your Exterior Paint Line</div>
                <div className="pkg-subtitle">
                  Your proposal was created with{" "}
                  <strong>{exterior.paintLabel}</strong>
                </div>
              </div>

              <div className="paint-grid exterior-paint-grid">
                {EXTERIOR_PAINT_OPTIONS.map((paint) => {
                  const optionCost = gallons * paint.pricePerGallon;
                  const diff = optionCost - originalPaintCost;
                  const isSelected = selectedExteriorPaint === paint.key;

                  return (
                      <button
                        key={paint.key}
                        type="button"
                        className={`paint-card ${isSelected ? "is-selected" : ""}`}
                        disabled={isApproved}
                        onClick={() => {
                          if (isApproved) return;
                          setSelectedExteriorPaint(paint.key);
                        }}
                      >
                      <div className="paint-card-image-wrap">
                        <img
                          src={paint.image}
                          alt={paint.label}
                          className="paint-card-image"
                          onError={(e) => {
                            e.currentTarget.style.display = "none";
                            e.currentTarget.parentElement.classList.add("is-placeholder");
                          }}
                        />

                        <div className="paint-card-placeholder">Product Image</div>
                      </div>

                      <div className="paint-card-body">
                        <div className="paint-card-name">{paint.label}</div>

                        <div className="paint-card-diff">
                          {isSelected ? (
                            <span className="paint-selected">Selected</span>
                          ) : diff > 0 ? (
                            <span>Upgrade: +{fmtMoney(diff)}</span>
                          ) : diff < 0 ? (
                            <span>Downgrade: -{fmtMoney(Math.abs(diff))}</span>
                          ) : (
                            <span>No price change</span>
                          )}
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            </section>
          )}
          {showPkgs.length > 0 ? (
          <div className="pkg-section">
            <div className="pkg-head">
              <div className="pkg-title">Select Your Package</div>
              <div className="pkg-subtitle">Choose the option that best fits your needs</div>
            </div>

            <div className="pkg-grid">
              {showPkgs.map((p, idx) => {
                const basePackageTotal = Number(p.total) || 0;
                const newTotal = basePackageTotal + paintAdjustment;

                // Decide selection
                const isSelected = (effectiveCurrentKey === p.key);

                // Make the biggest package "recommended" (or use your own rule)
                const hasSelection = !!effectiveCurrentKey;

                const isRecommended =
                  !hasSelection && (
                    p.key === "full" ||
                    /baseboard|doors|trim|full/i.test(p.label)
                  );

                // Normalize into 3 package names you want
                const name = fixedPackages ? p.label :
                  p.key === "walls_only"
                    ? "Walls Only"
                    : p.key === "walls_ceilings"
                      ? "Walls and Ceiling"
                      : "Walls, Ceiling, Baseboard and Doors";

                const features = p.measured ? [
                  ...(p.scopeItems || []).map(area => ({
                    label: [area.areaName, [...area.scope, ...(area.extras || []).map(extra => extra.label)].join(', ')].join(': '),
                    included: true
                  })),
                  ...(quote.exteriorScope?.additionalDetails ? [{ label: quote.exteriorScope.additionalDetails, included: true }] : []),
                  { label: 'Paint: ' + (quote.exterior?.paintLabel || quote.exterior?.paintType || quote.estimatorData?.paintGrade || 'As specified'), included: true }
                ] : fixedPackages ? (p.lineItems || []).map(item => ({label: `${item.title}: ${item.description}`, included:true})) : FEATURES_BY_KEY[p.key] ?? [];

                return (
                    <button
                      key={p.key}
                      type="button"
                      className={`pkg-card ${isSelected ? "is-selected" : ""} ${isRecommended ? "is-recommended" : ""}`}
                      disabled={isApproved || selectingPackage}
                      aria-pressed={isSelected}
                      onClick={() => {
                        if (isApproved) return;
                        handleSelectPackage(p.key);
                      }}
                    >
                    <div className="pkg-radio" aria-hidden="true">
                      <span className="pkg-radio-dot" />
                    </div>

                    {isRecommended ? <div className="pkg-badge">RECOMMENDED</div> : null}

                    <div className="pkg-name">{name}</div>

                    <div className="pkg-price">{fmtMoney(newTotal)}</div>

                    <div className="pkg-features">
                      {features.map((f) => (
                        <div key={f.label} className="pkg-feature">
                          <span className={`pkg-icon ${f.included ? "yes" : "no"}`}>
                            {f.included ? "✓" : "✕"}
                          </span>
                          <span className={`pkg-feature-text ${f.included ? "" : "muted"}`}>
                            {f.label}
                          </span>
                        </div>
                      ))}
                    </div>

                    <div className="pkg-cta">
                      {isSelected ? (
                        <span className="pkg-selected">✓ Selected</span>
                      ) : (
                        <span className="pkg-select">Select Package</span>
                      )}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
          ) : null}

            <div className={`pkg-footer${bankPaymentFailed && isApproved ? " has-note" : ""}`}>
              {bankPaymentFailed && isApproved && (
                <div className="pkg-footer-note" role="status">{bankPaymentFailedText}</div>
              )}
              <div className="pkg-footer-left">
                <div className="pkg-footer-label">PACKAGE TOTAL</div>
                <div className="pkg-footer-amt">{fmtMoney(displayedGrandTotal)}</div>
                {bankPaymentFailed && isApproved && (
                  <div className="pkg-footer-note-compact" role="status">{bankPaymentFailedText}</div>
                )}
              </div>

              <div className="pkg-footer-right">
                  <div className="pkg-deposit">
                    <div className="pkg-deposit-top">Start for only</div>
                    <div className="pkg-deposit-amt">{fmtMoney(deposit)} deposit</div>
                  </div>

                  <button
                    type="button"
                    className="pkg-approve"
                    onClick={() => { if (quoteExpiration(quote).canApprove) setSigOpen(true); else setExpirationClock(Date.now()); }}
                    disabled={approving || selectingPackage || !expiration.canApprove}
                  >
                    {isApproved ? "Approved" : expiration.expired ? "Expired" : "Approve"}
                  </button>

                {quote.status === "approved" && (
                  <button
                    type="button"
                    className={`pkg-approve ${depositPaid ? "paid" : ""}`}
                    onClick={()=> {setPaymentModalOpen(true)}}
                    disabled={Boolean(startingDeposit) || depositPaid || depositProcessing || confirmingDeposit}
                  >
                    {depositPaid
                      ? "Deposit Paid ✓"
                      : confirmingDeposit
                        ? "Confirming payment…"
                      : depositProcessing
                        ? (quote?.depositMethod === "ach" ? "Bank ACH payment processing" : "Payment processing")
                      : startingDeposit
                        ? "Opening Checkout..."
                        : `Pay ${fmtMoney(
                            quote.depositRequired ||
                            Math.round((Number(displayedGrandTotal|| 0) * 0.4) * 100) / 100
                          )} Deposit`}
                  </button>
                )}
              </div>
            </div>

          {quote.note ? (
            <div className="quote-note">
              <div className="quote-note-title">Note</div>
              <div className="quote-note-text">{quote.note}</div>
            </div>
          ) : null}

          {quote.status === "approved" && signatureUrl ? (
            <section className="quote-signature">
              <div className="quote-signature-title">Client Approval</div>

              <div className="quote-signature-card">
                <div className="quote-signature-row">
                  <div className="quote-signature-block">
                    <div className="quote-signature-label">Signed By</div>
                    <div className="quote-signature-value">{signatureName}</div>
                  </div>

                  <div className="quote-signature-block">
                    <div className="quote-signature-label">Date</div>
                    <div className="quote-signature-value">
                      {quote.approvedAt ? new Date(quote.approvedAt).toLocaleString() : "—"}
                    </div>
                  </div>
                </div>

                <div className="quote-signature-image-wrap">
                  <div className="quote-signature-label">Signature</div>
                  <img
                    src={signatureUrl}
                    alt="Client signature"
                    className="quote-signature-image"
                  />
                </div>
              </div>
            </section>
          ) : null}
        </section>

        {quote.terms ? (
          <section className="quote-terms">
            <div className="quote-terms-title">Terms of Service</div>
            <div className="quote-terms-body">
              {quote.terms.split("\n").map((line, idx) => (
                <p key={idx}>{line}</p>
              ))}
            </div>
          </section>
        ) : null}
      </div>
      {sigOpen && expiration.canApprove && (
      <CrmModal label="Quote actions" className="sig-backdrop" onClick={closeSignatureModal}>
        <div className="sig-modal" onClick={(e) => e.stopPropagation()}>
          <div className="sig-modal-head">
            <h3 className="sig-modal-title">Approve Estimate</h3>
            <p className="sig-modal-subtitle">
              Please sign below and type your full name to confirm approval.
            </p>
          </div>

          <div className="sig-canvas-wrap">
            <div className="sig-canvas-toolbar">
              <div className="sig-canvas-label">Customer Signature</div>
              <div className="sig-canvas-hint">Use your finger or mouse to sign</div>
            </div>

            <SignatureCanvas
              ref={sigRef}
              penColor="#111827"
              clearOnResize={false}
              canvasProps={{ className: "sig-canvas" }}
            />
          </div>

          <div className="sig-form">
            <div className="sig-field">
              <label className="sig-label">Full Name</label>
              <input
                className="sig-input"
                type="text"
                value={typedName}
                onChange={(e) => setTypedName(e.target.value)}
                placeholder="Type your full name"
                autoComplete="name"
              />
            </div>
          </div>

          <div className="sig-actions">
            <div className="sig-left-actions">
              <button
                type="button"
                className="sig-btn"
                onClick={() => sigRef.current?.clear()}
              >
                Clear
              </button>
            </div>

            <div className="sig-right-actions">
              <button
                type="button"
                className="sig-btn"
                onClick={closeSignatureModal}
              >
                Cancel
              </button>

              <button
                type="button"
                className="sig-btn primary"
                disabled={approving || !typedName.trim()}
                onClick={handleSubmitApproval}
              >
                {approving ? "Submitting..." : "Submit Approval"}
              </button>
            </div>
          </div>

          <div className="sig-note">
            By submitting, you confirm approval of the selected quote and its terms.
          </div>
        </div>
      </CrmModal>
      )}

        {paymentModalOpen && !depositPaid && !depositProcessing && (
          <CrmModal label="Quote actions" className="sig-backdrop" onClick={() => setPaymentModalOpen(false)}>
            <div className="sig-modal payment-modal" onClick={(e) => e.stopPropagation()}>
              <div className="sig-modal-head">
                <h3 className="sig-modal-title">Choose Payment Method</h3>
                <p className="sig-modal-subtitle">
                  Select how you would like to pay your deposit.
                </p>
                {bankPaymentFailed && (
                  <p className="payment-failed-note" role="status">{bankPaymentFailedText}</p>
                )}
              </div>

              <div className="payment-methods">
                <div className="payment-card">
                  <div className="payment-card-title">Check</div>
                  <div className="payment-card-text">
                    Mail check payable to <strong>Brushline Services</strong>
                  </div>
                  <div className="payment-card-subtext">
                    3261 Magnolia Pond Dr #104<br />
                    Naples, FL 34116
                  </div>
                </div>

                <div className="payment-card">
                  <div className="payment-card-title">Zelle</div>
                  <div className="payment-card-text">
                    Send payment to:
                  </div>
                  <div className="payment-card-subtext">
                    <strong>239-777-3713</strong>
                  </div>
                </div>

                <div className="payment-card stripe-option">
                  <div className="payment-card-title">Card / Whop</div>
                  <div className="payment-card-text">
                    Pay securely online by card.
                  </div>
                  <div className="payment-card-subtext">
                    Deposit: {fmtMoney(cardCharge.deposit)}<br />
                    Processing fee: {fmtMoney(cardCharge.fee)}<br />
                    <strong>Total charged: {fmtMoney(cardCharge.total)}</strong>
                  </div>

                  <div className="payment-fee-note">
                    Card payments include a processing fee.
                  </div>

                  <button
                    type="button"
                    className="sig-btn primary"
                    onClick={() => handleStartDeposit("card")}
                    disabled={Boolean(startingDeposit)}
                  >
                    {startingDeposit === "card" ? "Opening Checkout..." : `Continue to Whop – ${fmtMoney(cardCharge.total)}`}
                  </button>
                </div>

                <div className="payment-card stripe-option">
                  <div className="payment-card-title">Bank ACH</div>
                  <div className="payment-card-text">
                    Pay securely online from your US bank account.
                  </div>
                  <div className="payment-card-subtext">
                    Deposit: {fmtMoney(achCharge.deposit)}<br />
                    Processing fee: {fmtMoney(achCharge.fee)}<br />
                    <strong>Total charged: {fmtMoney(achCharge.total)}</strong>
                  </div>

                  <div className="payment-fee-note">
                    Bank ACH payments include a processing fee (max $5) and take about 4 business days to clear.
                  </div>

                  <button
                    type="button"
                    className="sig-btn primary"
                    onClick={() => handleStartDeposit("ach")}
                    disabled={Boolean(startingDeposit)}
                  >
                    {startingDeposit === "ach" ? "Opening Checkout..." : `Continue to Whop – ${fmtMoney(achCharge.total)}`}
                  </button>
                </div>
              </div>

              <div className="sig-actions">
                <div className="sig-right-actions">
                  <button
                    type="button"
                    className="sig-btn"
                    onClick={() => setPaymentModalOpen(false)}
                  >
                    Close
                  </button>
                </div>
              </div>
            </div>
          </CrmModal>
        )}

        <PdfPrintPreview open={Boolean(printPreviewUrl)} url={printPreviewUrl} title={`Estimate ${getQuoteNumber(quote || { id })}`} onClose={closePrintPreview} />
        {photoPreview && (
          <div
            className="quote-photo-lightbox"
            onClick={() => setPhotoPreview(null)}
          >
            <div
              className="quote-photo-lightbox-dialog"
              role="dialog"
              aria-modal="true"
              aria-label="Project photo preview"
              onClick={(event) => event.stopPropagation()}
            >
              <button
                type="button"
                className="quote-photo-lightbox-close"
                aria-label="Close photo"
                onClick={() => setPhotoPreview(null)}
              >
                ×
              </button>
              <img src={photoPreview.url} alt={photoPreview.alt} />
            </div>
          </div>
        )}
    </div>
  );
}
