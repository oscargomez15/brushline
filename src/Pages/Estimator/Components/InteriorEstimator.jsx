import PackageOptions, { usePackageOptions } from './PackageOptions';
import { showNotice } from "../../../Components/CrmDialog";
import React, { useEffect, useMemo, useState, useRef } from "react";
import AreaWizard from "./AreaWizard";
import { Link } from "react-router-dom";
import { DEFAULT_RATES } from "../../../utils/productionRates";
import { requestRates } from "../ProductionRates";
import SortableAreaCard from "./SortableAreaCard";

import netlifyIdentity from "netlify-identity-widget";
import { useNavigate } from "react-router-dom";


import { PAINT_GRADE_OPTIONS } from "../constants";
import { computeAreaCalc, computeJobTotals, EMPTY_CALC } from "../calc";
import { fmt, fmtMoney, fmtDollar, fmtHours } from "../format";

import EmptyState from "./EmptyState";
import InternalProductionSummary from "./InternalProductionSummary";

import {
  DndContext,
  closestCenter,
  PointerSensor,
  KeyboardSensor,
  useSensor,
  useSensors,
} from "@dnd-kit/core";

import {
  SortableContext,
  verticalListSortingStrategy,
  sortableKeyboardCoordinates,
} from "@dnd-kit/sortable";

  const reorderById = (items, activeId, overId) => {
  const oldIndex = items.findIndex((i) => i.id === activeId);
  const newIndex = items.findIndex((i) => i.id === overId);
  if (oldIndex === -1 || newIndex === -1) return items;

  const next = [...items];
  const [moved] = next.splice(oldIndex, 1);
  next.splice(newIndex, 0, moved);
  return next;
};

const WALL_SHEEN_OPTIONS = [
  { label: "Flat", value: "flat" },
  { label: "Eggshell", value: "eggshell" },
  { label: "Satin", value: "satin" },
];

const NO_AREAS = [];
export const InteriorEstimator = ({
  customer,
  initialAreas = NO_AREAS,
  initialPricing = null,
  initialPaintGrade = null,
  draftData = null,
  initialQuote,
  onDraftChange,
  internalNotes = "",
}) => {
    const editor = usePackageOptions(initialQuote || draftData);
    const navigate = useNavigate();
    const draftEstimator = draftData?.estimatorData || {};
    const restoredAreas = useMemo(
      () => (initialAreas.length ? initialAreas : draftEstimator.areas || []),
      [draftEstimator.areas, initialAreas]
    );
    const [rateDefaults,setRateDefaults] = useState(DEFAULT_RATES);
    const [ratesLoading,setRatesLoading] = useState(true);
    const [ratesError,setRatesError] = useState('');
    const [areaDraft,setAreaDraft] = useState(null);
    useEffect(()=>{let live=true;requestRates().then(data=>{if(live){setRateDefaults(data.rates);if(!ratesInitialized.current){ratesInitialized.current=true;setWallPricePerSqft(data.rates.wallPricePerSqft);setCeilingPricePerSqft(data.rates.ceilingPricePerSqft);setDoorPrice(data.rates.doorPrice);setBaseboardPricePerLf(data.rates.baseboardPricePerLf);setTrimPricePerLf(data.rates.trimPricePerLf);setTrimWidthIn(data.rates.trimWidthIn ?? DEFAULT_RATES.trimWidthIn);}}}).catch(e=>{if(live)setRatesError(e.message);}).finally(()=>{if(live)setRatesLoading(false);});return()=>{live=false;};},[]);
    const restoredPricing = initialPricing || draftEstimator.pricing || null;
    const hasSavedPricing = useRef(Boolean(restoredPricing)).current;
    const restoredPaintGrade = initialPaintGrade || draftEstimator.paintGrade || null;

    const [wallPricePerSqft, setWallPricePerSqft] = useState(
      restoredPricing?.wallPricePerSqft ?? "1.25"
    );
    const [ceilingPricePerSqft, setCeilingPricePerSqft] = useState(
      restoredPricing?.ceilingPricePerSqft ?? "1.25"
    );
    const [doorPrice, setDoorPrice] = useState(
      restoredPricing?.doorPrice ?? "100"
    );
    const [baseboardPricePerLf, setBaseboardPricePerLf] = useState(
      restoredPricing?.baseboardPricePerLf ?? "1.25"
    );

    const [trimPricePerLf,setTrimPricePerLf] = useState(restoredPricing?.trimPricePerLf ?? DEFAULT_RATES.trimPricePerLf);
    const [trimWidthIn,setTrimWidthIn] = useState(restoredPricing?.trimWidthIn ?? DEFAULT_RATES.trimWidthIn);
    const [paintGrade, setPaintGrade] = useState(
      restoredPaintGrade || "promar200"
    );
    const [wallSheen, setWallSheen] = useState(restoredPricing?.wallSheen ?? "eggshell");
    const [isColorChange, setIsColorChange] = useState(restoredPricing?.isColorChange ?? false);
    const [materialsMarkupPct, setMaterialsMarkupPct] = useState(restoredPricing?.materialsMarkupPct ?? "20");
    const [areas, setAreas] = useState(
      Array.isArray(restoredAreas) ? restoredAreas : []
    );

  // Hydrate once per estimator mount; parent draft echoes must not reset in-progress edits.
  const ratesInitialized = useRef(Boolean(restoredPricing));


  useEffect(() => {
    if (!onDraftChange || ratesLoading || (ratesError && !hasSavedPricing)) return;
    const timeout = setTimeout(() => {
      onDraftChange({
        packageDraft: editor.options,
        jobType: "interior",
        customer,
        estimatorData: {
          areas,
          paintGrade,
          pricing: {
            wallPricePerSqft,
            ceilingPricePerSqft,
            doorPrice,
            baseboardPricePerLf,
          trimPricePerLf,
          trimWidthIn,
            isColorChange,
            materialsMarkupPct,
            wallSheen,
          },
        },
      });
    }, 250);
    return () => clearTimeout(timeout);
  }, [
    areas, trimWidthIn, trimPricePerLf, baseboardPricePerLf, ceilingPricePerSqft, customer, doorPrice,
    isColorChange, materialsMarkupPct, onDraftChange, paintGrade, editor.options,
    wallPricePerSqft, wallSheen, ratesLoading, ratesError, hasSavedPricing,
  ]);

      // Summary collapse


      // Simple id helper (CRA-safe)
      const uid = () => `${Date.now()}-${Math.random().toString(16).slice(2)}`;

      const createArea = () => ({
        id: uid(),
        name: "",
        clientLabel: "",
        paintTrim: false,
        trimLf: "0",
        trimWidthIn,
        trimMeasurement: "perimeter",
        length: "",
        width: "",
        height: "",
        furnitureMove: false,
        collapsed: false,

        // doors
        doorCount: "0",
        doorWidthIn: "36",
        doorHeightIn: "80",
    
        // baseboard
        baseboardHeightChoice: "5.25",
        baseboardHeightCustomIn: "",
    
        // scope defaults (match what you had)
        paintWalls: true,
        paintCeiling: true,
        paintDoors: false,
        paintBaseboard: false,

        addons: [],
      });
    
      const addArea = () => {
      setAreaDraft(createArea());
    };
      const removeArea = (id) => setAreas((prev) => prev.filter((a) => a.id !== id));
      const updateArea = (id, key, value) =>
        setAreas((prev) => prev.map((a) => (a.id === id ? { ...a, [key]: value } : a)));

    
      // Pricing object passed into calc engine
      const pricing = useMemo(
        () => ({
          wallRate: parseFloat(wallPricePerSqft) || 0,
          ceilingRate: parseFloat(ceilingPricePerSqft) || 0,
          doorRate: parseFloat(doorPrice) || 0,
          baseboardRate: parseFloat(baseboardPricePerLf) || 0,
          trimRate: parseFloat(trimPricePerLf) || 0,
          trimWidthIn: Number(trimWidthIn),
          paintCoverageSqftPerGallon: isColorChange ? 175 : 350,
          isColorChange,
        }),
        [
          wallPricePerSqft,
          ceilingPricePerSqft,
          doorPrice,
          baseboardPricePerLf,
          trimPricePerLf,
          trimWidthIn,
          isColorChange,
        ]
      );
    
      // Per-area calculations (pure)
      const perArea = useMemo(
        () => areas.map((a) => computeAreaCalc(a, pricing)),
        [areas, pricing]
      );
    
      // O(1) lookup by id in render
      const perAreaById = useMemo(() => {
        const m = new Map();
        perArea.forEach((c) => m.set(c.id, c));
        return m;
      }, [perArea]);
    
      // Paint price per gallon from selected grade
      const paintPricePerGallon = useMemo(() => {
        return PAINT_GRADE_OPTIONS.find((g) => g.value === paintGrade)?.pricePerGallon || 0;
      }, [paintGrade]);
    
      // Job totals
        const { grandTotal, totalJobGallons, totalPaintMaterialCost } = useMemo(
        () => computeJobTotals(perArea, paintPricePerGallon),
        [perArea, paintPricePerGallon]
        );

        const materialsMarkupRate = (parseFloat(materialsMarkupPct) || 0) / 100;

        const totalMaterialsWithMarkup = useMemo(() => {
          return totalPaintMaterialCost * (1 + materialsMarkupRate);
        }, [totalPaintMaterialCost, materialsMarkupRate]);

        const finalGrandTotal = useMemo(() => {
          return grandTotal + totalMaterialsWithMarkup;
        }, [grandTotal, totalMaterialsWithMarkup]);
    
      const sensors = useSensors(
      useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
      useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates })
    );
    
    const handleDragEnd = (event) => {
      const { active, over } = event;
      if (!over || active.id === over.id) return;
    
      setAreas((prev) => reorderById(prev, active.id, over.id));
    };

function detectPackageKey(areas) {
  const hasWalls = areas.some((a) => a.paintWalls);
  const hasCeilings = areas.some((a) => a.paintCeiling);
  const hasBaseboards = areas.some((a) => a.paintBaseboard);
  const hasDoors = areas.some((a) => a.paintDoors);

  if (areas.some(a=>a.paintTrim)) return "custom";
  if (hasWalls && hasCeilings && hasBaseboards && hasDoors) return "full";
  if (hasWalls && hasCeilings && !hasBaseboards && !hasDoors) return "walls_ceilings";
  if (hasWalls && !hasCeilings && !hasBaseboards && !hasDoors) return "walls_only";

  return "custom";
}

  const applyPackageToAreas = (areas, key) => {
    return areas.map((a) => {
      if (key === "walls_only") {
        return { ...a, paintWalls: true, paintCeiling: false, paintBaseboard: false, paintDoors: false, paintTrim: false };
      }
      if (key === "walls_ceilings") {
        return { ...a, paintWalls: true, paintCeiling: true, paintBaseboard: false, paintDoors: false, paintTrim: false };
      }
      // full
      return { ...a, paintWalls: true, paintCeiling: true, paintBaseboard: true, paintDoors: true };
    });
  };

  const computeGrandTotalForAreas = (areasVariant) => {
    const perAreaVariant = areasVariant.map((a) => computeAreaCalc(a, pricing));
    const totals = computeJobTotals(perAreaVariant, paintPricePerGallon);

    const materialsWithMarkup =
      totals.totalPaintMaterialCost * (1 + ((parseFloat(materialsMarkupPct) || 0) / 100));

    return totals.grandTotal + materialsWithMarkup;
  };

  const buildScopeItems = (areas) => {
    return areas.map((a, idx) => {
      const areaName = a.clientLabel?.trim() ? a.clientLabel : (a.name || "").trim() || `Area ${idx + 1}`;

      const scope = [];

      if (a.paintWalls) scope.push("Walls");
      if (a.paintCeiling) scope.push("Ceilings");
      if (a.paintDoors) scope.push("Doors");
      if (a.paintBaseboard) scope.push("Baseboards");
      if (a.paintTrim) scope.push("Trim");

      const extras = (a.addons || [])
      .filter(x => (x.label || "").trim())
      .map(x => ({
        label: x.label.trim(),
        price: Number(x.price) || 0,
      }));


      return {
        areaId: a.id,
        areaName,
        scope, // array of strings
        extras,
      };
    });
  };

  const selectedPackageKey = detectPackageKey(areas);
  const upgradesNeedDoors = selectedPackageKey !== "full";
  const upgradesNeedBaseboards = selectedPackageKey !== "full";

  const handleGenerateQuote = async () => {
    const editingQuoteId = localStorage.getItem("editingQuoteId");
    const user = netlifyIdentity.currentUser();
    const token = user ? await user.jwt() : null;

  if (!token) {
    showNotice("You must be logged in to generate a quote.");
    return;
  }
  const scopeItems = buildScopeItems(areas);

  const packageDefs = [
    { key: "walls_only", label: "Walls Only" },
    { key: "walls_ceilings", label: "Walls + Ceilings" },
    { key: "full", label: areas.some(a=>a.paintTrim) ? "Walls + Ceilings + Baseboards + Doors + Trim" : "Walls + Ceilings + Baseboards + Doors" },
  ];

  const scopePackages = packageDefs.map((p) => {
    const areasForPkg = applyPackageToAreas(areas, p.key);
    const pkgTotal = computeGrandTotalForAreas(areasForPkg);
    return { key: p.key, label: p.label, total: pkgTotal };
  });

  // Build your payload from your existing totals
  const payload = {
    id: editingQuoteId || undefined,
    jobType: "interior",
    grandTotal:finalGrandTotal,
    totalGallons: totalJobGallons,
    wallSheen,

    companyName: "Brushline Services",
    validForDays: 30,

    customerId: customer?.customerId || null,
    customer: {
      firstName: customer?.firstName || "",
      lastName: customer?.lastName || "",
      address: customer?.address || "",
      unit: customer?.unit || "",
      email: customer?.email || "",
      phone: customer?.phone || "",
    },

    note: "Thanks for having us out — excited about this project!",
    internalNotes,
    scopeItems,

    lineItems: [],
    ...editor.build({ total: finalGrandTotal, scopeItems, measured: true }, { selectedPackageKey, scopePackages }),

    estimatorData: {
      areas,
      pricing: {
          wallPricePerSqft,
          ceilingPricePerSqft,
          doorPrice,
          baseboardPricePerLf,
          trimPricePerLf,
          trimWidthIn,
          isColorChange,
          materialsMarkupPct,
          wallSheen,
        },
      paintGrade,
      originalPaintGrade: paintGrade,
      materials: {
        paintGrade,
        originalPaintGrade: paintGrade,
        totalGallons: totalJobGallons,
        paintPricePerGallon,
        baseMaterialCost: totalPaintMaterialCost,
        materialsMarkupPct: parseFloat(materialsMarkupPct) || 0,
        totalMaterialsWithMarkup,
        includedInPrice: true,
      },
    },
  };

  const endpoint = editingQuoteId
    ? "/.netlify/functions/update-quote"
    : "/.netlify/functions/create-quote";

  if (editingQuoteId) {
    payload.id = editingQuoteId;
  }
  const res = await fetch(endpoint, {
  method: "POST",
  headers: {
    "Content-Type": "application/json",
    Authorization: `Bearer ${token}`,
  },
  body: JSON.stringify(payload),
});
  // const res = await fetch("/.netlify/functions/create-quote", {
  //   method: "POST",
  //   headers: {
  //     "Content-Type": "application/json",
  //     Authorization: `Bearer ${token}`, // ✅ Identity JWT
  //   },
  //   body: JSON.stringify(payload),
  // });

  const data = await res.json();
  if (!res.ok) {
    showNotice(data?.error || "Failed to create quote");
    return;
  }

  localStorage.removeItem("editingQuoteId");
  localStorage.removeItem("editingQuoteData");
  localStorage.removeItem("estimateDraft");

  navigate(data.url);
};

  return (
    <div>
    <h1>Interior Estimator</h1>
    <PackageOptions editor={editor} total={finalGrandTotal} measured />
    {areaDraft && <AreaWizard initialArea={areaDraft} editing={areas.some(a=>a.id===areaDraft.id)} trimWidthIn={trimWidthIn} onClose={()=>setAreaDraft(null)} onSave={area=>{setAreas(previous=>previous.some(a=>a.id===area.id)?previous.map(a=>a.id===area.id?area:a):[...previous,area]);setAreaDraft(null);}} />}
                <p>This tool is to be used exclusively by Authorized Employees.</p>
    
                <div className="price-inputs">
                <h2>Paint & materials</h2>
                <p>Surface prices are managed in <Link to="/crm/production-rates">Production Rates</Link>. Existing estimates keep their saved rates.</p>
                {ratesLoading && <p role="status">Loading production rates…</p>}
                {ratesError && <p role="alert">{ratesError} Refresh the page to retry loading rates. Existing saved estimates retain their pricing.</p>}
    
                <div className="price-input-items">
                    <label>
                    <span>Paint Grade (SW)</span>
                    <select
                        className="dim-input"
                        value={paintGrade}
                        onChange={(e) => setPaintGrade(e.target.value)}
                    >
                        {PAINT_GRADE_OPTIONS.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                            {opt.label}
                        </option>
                        ))}
                    </select>
                    </label>

                    <label>
                      <span>Wall Sheen</span>
                      <select
                        className="dim-input"
                        value={wallSheen}
                        onChange={(e) => setWallSheen(e.target.value)}
                      >
                        {WALL_SHEEN_OPTIONS.map((opt) => (
                          <option key={opt.value} value={opt.value}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                    </label>

                    <label>
                      <span>Materials Markup (%)</span>
                      <input
                        type="text"
                        inputMode="decimal"
                        className="dim-input"
                        value={materialsMarkupPct}
                        onChange={(e) => setMaterialsMarkupPct(e.target.value)}
                      />
                    </label>

                    <label className="price-checkbox">
                      <span>Change of Color</span>
                      <input
                        type="checkbox"
                        checked={isColorChange}
                        onChange={(e) => setIsColorChange(e.target.checked)}
                      />
                    </label>
                </div>
                </div>
    
            {/* prevent Enter submitting */}
            <form className="paint-calculator-form" onSubmit={(e) => e.preventDefault()}>
            <DndContext
                sensors={sensors}
                collisionDetection={closestCenter}
                onDragEnd={handleDragEnd}
            >
                <SortableContext
                items={areas.map((a) => a.id)}
                strategy={verticalListSortingStrategy}
                >
                {areas.length === 0 ? (
                <EmptyState />
                ) : (
                areas.map((area) => {
                    const calc = perAreaById.get(area.id) ?? EMPTY_CALC;
    
                    return (
                    <SortableAreaCard
                    key={area.id}
                    id={area.id}               // 👈 REQUIRED
                    area={area}
                    calc={calc}
                    onEdit={() => setAreaDraft({...area,addons:(area.addons||[]).map(a=>({...a}))})}
                    onRemove={() => removeArea(area.id)}
                    onUpdate={(key, value) => updateArea(area.id, key, value)}
                    forceDoorInputs={upgradesNeedDoors}
                    forceBaseboardInputs={upgradesNeedBaseboards}
                    fmt={fmt}
                    fmtMoney={fmtMoney}
                    fmtDollar={fmtDollar}
                    fmtHours={fmtHours}
                    />
                    );
                })
                )}
                </SortableContext>
                </DndContext>
    
                <button type="button" onClick={addArea} disabled={ratesLoading || Boolean(ratesError && !hasSavedPricing)} className="add-area-btn add">
                + Add Area
                </button>
    
              <InternalProductionSummary calcs={perArea} rates={{...DEFAULT_RATES,...rateDefaults}} paintCost={totalPaintMaterialCost} materialsCharge={totalMaterialsWithMarkup} loading={ratesLoading} error={ratesError} />
            </form>
            <button type="button" className="generate-btn add" disabled={!editor.valid(finalGrandTotal) || ratesLoading || Boolean(ratesError && !hasSavedPricing)} onClick={handleGenerateQuote}>
            Generate Client Quote
            </button>
    </div>
  )
}
export default InteriorEstimator;

