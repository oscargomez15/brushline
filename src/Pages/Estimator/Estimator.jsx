import CrmModal from "../../Components/CrmModal";
import React, { useCallback, useEffect, useState } from "react";
import { useLocation } from "react-router-dom";
import "../../Styling/PaintCalculator.css";
import ExteriorEstimator from "./Components/ExteriorEstimator";
import { InteriorEstimator } from "./Components/InteriorEstimator";
import { StartEstimate } from "./Components/StartEstimate";
import HandymanEstimator from "./Components/HandymanEstimator";
import { FiArrowRight, FiHome, FiLayers, FiSun, FiTool } from "react-icons/fi";
import { JobCosts } from '../Estimates/JobCosts';

const readEstimateDraft = () => {
  try {
    return JSON.parse(localStorage.getItem("estimateDraft") || "null");
  } catch {
    return null;
  }
};

export const Estimator = () => {
  const location = useLocation();
  const [estimateTab, setEstimateTab] = useState('estimate');
  const [costsVisited, setCostsVisited] = useState(false);
  const [draftData, setDraftData] = useState(readEstimateDraft);
  const [jobType, setJobType] = useState(() => localStorage.getItem("jobType") || "");
  const [step, setStep] = useState(() => localStorage.getItem("estimateStep") || "customer");
  const [estimateMethod, setEstimateMethod] = useState(
    () => localStorage.getItem("estimateMethod") || ""
  );
  const [customerModalOpen, setCustomerModalOpen] = useState(false);
  const [notesModalOpen, setNotesModalOpen] = useState(false);
  const [draftSavedMessage, setDraftSavedMessage] = useState("");
  const [internalNotes, setInternalNotes] = useState(
    () => readEstimateDraft()?.internalNotes || ""
  );

  const [editingQuoteData, setEditingQuoteData] = useState(
    location.state?.editingQuoteData || null
  );

  useEffect(() => {
    if (location.state?.editingQuoteData) {
      setEditingQuoteData(location.state.editingQuoteData);
      return;
    }

    try {
      const savedId = localStorage.getItem("editingQuoteId");
      const saved = JSON.parse(localStorage.getItem("editingQuoteData") || "null");

      if (savedId && saved && saved.id === savedId) {
        setEditingQuoteData(saved);
        console.log("editingQuoteData loaded in Estimator:", saved);
      } else {
        setEditingQuoteData(null);
      }
    } catch {
      setEditingQuoteData(null);
    }
  }, [location.state]);

  useEffect(() => {
    if (!editingQuoteData?.id) return;
    if (!["interior", "exterior"].includes(editingQuoteData.jobType)) return;

    const method = editingQuoteData.estimatorData || editingQuoteData.exterior ? "detailed" : "quick";
    setJobType(editingQuoteData.jobType);
    setEstimateMethod(method);
    setStep("calculator");
    localStorage.setItem("jobType", editingQuoteData.jobType);
    localStorage.setItem("estimateMethod", method);
    localStorage.setItem("estimateStep", "calculator");
  }, [editingQuoteData]);

  useEffect(() => {
    if (editingQuoteData?.id) {
      setInternalNotes(editingQuoteData.internalNotes || "");
    }
  }, [editingQuoteData]);

  const interiorInitialAreas =
    editingQuoteData?.jobType === "interior"
      ? editingQuoteData?.estimatorData?.areas || []
      : [];

  const interiorInitialPricing =
    editingQuoteData?.jobType === "interior"
      ? editingQuoteData?.estimatorData?.pricing || null
      : null;

  const interiorInitialPaintGrade =
    editingQuoteData?.jobType === "interior"
      ? editingQuoteData?.estimatorData?.paintGrade || null
      : null;

  const isEditing = Boolean(editingQuoteData?.id);

  const [customer, setCustomer] = useState(() => {
    try {
      return JSON.parse(localStorage.getItem("estimateCustomer") || "null");
    } catch {
      return null;
    }
  });

  useEffect(() => {
    if (!customer || isEditing) return;

    const nextDraft = {
      ...(draftData || {}),
      customer,
      jobType,
      estimateMethod,
      step,
      internalNotes,
      updatedAt: new Date().toISOString(),
    };
    localStorage.setItem("estimateDraft", JSON.stringify(nextDraft));
    setDraftData(nextDraft);
    // Component-specific calculator data is merged through handleDraftChange.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [customer, jobType, estimateMethod, step, internalNotes, isEditing]);

  const handleInternalNotesChange = (event) => {
    const value = event.target.value;
    setInternalNotes(value);

    if (!isEditing) {
      setDraftData((previous) => {
        const next = {
          ...(previous || {}),
          customer,
          jobType,
          estimateMethod,
          step,
          internalNotes: value,
          updatedAt: new Date().toISOString(),
        };
        localStorage.setItem("estimateDraft", JSON.stringify(next));
        return next;
      });
    }
  };

  const handleDraftChange = useCallback((calculatorData) => {
    if (isEditing) return;
    setDraftData((previous) => {
      const next = {
        ...(previous || {}),
        customer,
        jobType,
        estimateMethod,
        step,
        calculatorData,
        updatedAt: new Date().toISOString(),
      };
      localStorage.setItem("estimateDraft", JSON.stringify(next));
      return next;
    });
  }, [customer, estimateMethod, isEditing, jobType, step]);

  const saveDraftNow = () => {
    if (!customer || isEditing) return;

    const nextDraft = {
      ...(draftData || {}),
      customer,
      jobType,
      estimateMethod,
      step,
      internalNotes,
      updatedAt: new Date().toISOString(),
    };

    localStorage.setItem("estimateDraft", JSON.stringify(nextDraft));
    setDraftData(nextDraft);
    setDraftSavedMessage("Draft saved. You can safely come back later.");
    window.setTimeout(() => setDraftSavedMessage(""), 3500);
  };

  const getInitials = (cust) => {
    const f = (cust?.firstName || "").trim();
    const l = (cust?.lastName || "").trim();
    const first = f ? f[0].toUpperCase() : "";
    const last = l ? l[0].toUpperCase() : "";
    return (first + last) || "?";
  };

  const editCustomer = () => {
    setCustomerModalOpen(true);
  };

  if (step === "calculator" && (!customer || !jobType)) {
    setStep(customer ? "jobType" : "customer");
    localStorage.setItem("estimateStep", customer ? "jobType" : "customer");
  }

  const chooseJobType = (type) => {
    setEditingQuoteData(null);
    localStorage.removeItem("editingQuoteId");
    localStorage.removeItem("editingQuoteData");

    setJobType(type);
    localStorage.setItem("jobType", type);

    setEstimateMethod(["handyman", "drywall", "general_install"].includes(type) ? "quick" : "");
    if (["handyman", "drywall", "general_install"].includes(type)) {
      localStorage.setItem("estimateMethod", "quick");
      setStep("calculator");
      localStorage.setItem("estimateStep", "calculator");
    } else {
      localStorage.removeItem("estimateMethod");
      setStep("estimateMethod");
      localStorage.setItem("estimateStep", "estimateMethod");
    }
  };

  const chooseEstimateMethod = (method) => {
    setEstimateMethod(method);
    localStorage.setItem("estimateMethod", method);
    setStep("calculator");
    localStorage.setItem("estimateStep", "calculator");
  };

  const goBackFromCalculator = () => {
    const previousStep = ["interior", "exterior"].includes(jobType)
      ? "estimateMethod"
      : "jobType";

    setStep(previousStep);
    localStorage.setItem("estimateStep", previousStep);
  };

  const handleCustomerNext = (cust) => {
    setCustomer(cust);
    localStorage.setItem("estimateCustomer", JSON.stringify(cust));

    setStep("jobType");
    localStorage.setItem("estimateStep", "jobType");
  };

  const handleCustomerChange = (cust) => {
    setCustomer(cust);
    localStorage.setItem("estimateCustomer", JSON.stringify(cust));
    setCustomerModalOpen(false);
  };

  if (step === "customer") {
    return (
      <section className="paint-calculator-wrapper">
        <div className="content-wrapper-jobs">
          <div className="jobtype-card">
            <StartEstimate
              initialCustomer={customer}
              onNext={handleCustomerNext}
            />
          </div>
        </div>
      </section>
    );
  }

  if (step === "jobType") {
    return (
      <section className="paint-calculator-wrapper">
        <div className="content-wrapper-jobs estimate-type-screen">
          <div className="estimate-type-heading">
            <span className="estimate-type-kicker">New estimate</span>
            <h1>What are we working on?</h1>

          </div>

          <div className="jobtype-actions">
            <button
              type="button"
              className="job-type-opt job-type-interior"
              onClick={() => chooseJobType("interior")}
            >
              <span className="job-type-icon"><FiHome aria-hidden="true" /></span>
              <span className="job-type-copy">
                <strong>Interior Painting</strong>
              </span>
              <FiArrowRight className="job-type-arrow" aria-hidden="true" />
            </button>

            <button
              type="button"
              className="job-type-opt job-type-exterior"
              onClick={() => chooseJobType("exterior")}
            >
              <span className="job-type-icon"><FiSun aria-hidden="true" /></span>
              <span className="job-type-copy">
                <strong>Exterior Painting</strong>
              </span>
              <FiArrowRight className="job-type-arrow" aria-hidden="true" />
            </button>

            <button
              type="button"
              className="job-type-opt job-type-drywall"
              onClick={() => chooseJobType("drywall")}
            >
              <span className="job-type-icon"><FiLayers aria-hidden="true" /></span>
              <span className="job-type-copy">
                <strong>Drywall Installation / Repair</strong>
              </span>
              <FiArrowRight className="job-type-arrow" aria-hidden="true" />
            </button>

            <button
              type="button"
              className="job-type-opt job-type-handyman"
              onClick={() => chooseJobType("handyman")}
            >
              <span className="job-type-icon"><FiTool aria-hidden="true" /></span>
              <span className="job-type-copy">
                <strong>Multiple Services</strong>
              </span>
              <FiArrowRight className="job-type-arrow" aria-hidden="true" />
            </button>
            <button type="button" className="job-type-opt job-type-handyman" onClick={() => chooseJobType("general_install")}><span className="job-type-icon"><FiTool aria-hidden="true" /></span><span className="job-type-copy"><strong>General Install</strong></span><FiArrowRight className="job-type-arrow" aria-hidden="true" /></button>
          </div>

          <button
            type="button"
            className="collapse-area-btn"
            onClick={() => {
              setStep("customer");
              localStorage.setItem("estimateStep", "customer");
            }}
            style={{ marginTop: 12 }}
          >
            Back
          </button>
        </div>
      </section>
    );
  }

  if (step === "estimateMethod" && (jobType === "interior" || jobType === "exterior")) {
    const paintingLabel = jobType === "interior" ? "Interior Painting" : "Exterior Painting";

    return (
      <section className="paint-calculator-wrapper">
        <div className="content-wrapper-jobs">
          <h1>How would you like to estimate?</h1>
          <p>Choose the level of detail that fits this {paintingLabel.toLowerCase()} project.</p>

          <div className="estimate-method-grid">
            <button
              type="button"
              className="estimate-method-card"
              onClick={() => chooseEstimateMethod("detailed")}
            >
              <span className="estimate-method-kicker">Measurement based</span>
              <strong>Detailed Calculator</strong>
              <span>
                Calculate pricing from walls, dimensions, surfaces, and production details.
              </span>
            </button>

            <button
              type="button"
              className="estimate-method-card"
              onClick={() => chooseEstimateMethod("quick")}
            >
              <span className="estimate-method-kicker">Simple and flexible</span>
              <strong>Quick Line Items</strong>
              <span>
                Add your own work descriptions and prices without measuring every wall.
              </span>
            </button>
          </div>

          <button
            type="button"
            className="collapse-area-btn"
            onClick={() => {
              setJobType("");
              localStorage.removeItem("jobType");
              setStep("jobType");
              localStorage.setItem("estimateStep", "jobType");
            }}
            style={{ marginTop: 12 }}
          >
            Back
          </button>
        </div>
      </section>
    );
  }

  return (
    <section className="paint-calculator-wrapper estimator-workspace-screen">
      <div className="content-wrapper">
        <div className="jc-tabs" role="tablist" aria-label="Estimate workspace" onKeyDown={event => {
          if (!isEditing || !['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
          event.preventDefault();
          const next = event.key === 'Home' ? 'estimate' : event.key === 'End' ? 'costs' : estimateTab === 'estimate' ? 'costs' : 'estimate';
          setEstimateTab(next); if (next === 'costs') setCostsVisited(true);
          document.getElementById(`estimate-tab-${next}`)?.focus();
        }}>
          <button type="button" role="tab" id="estimate-tab-estimate" aria-controls="estimate-panel-estimate" aria-selected={estimateTab === 'estimate'} tabIndex={estimateTab === 'estimate' ? 0 : -1} onClick={() => setEstimateTab('estimate')}>Estimate</button>
          <button type="button" role="tab" id="estimate-tab-costs" aria-controls="estimate-panel-costs" aria-selected={estimateTab === 'costs'} tabIndex={estimateTab === 'costs' ? 0 : -1} disabled={!isEditing} title={!isEditing ? 'Save the estimate first, then open Job Costs from the estimates list.' : undefined} onClick={() => { setEstimateTab('costs'); setCostsVisited(true); }}>Job Costs</button>
        </div>
        {!isEditing && <p className="jc-note">Save your estimate first, then open Job Costs from the estimates list.</p>}
        <div className="jc-panel" role="tabpanel" id="estimate-panel-estimate" aria-labelledby="estimate-tab-estimate" hidden={estimateTab !== 'estimate'}>
        {!isEditing && (
          <div className="estimator-draft-toolbar">
            <button
              type="button"
              className="collapse-area-btn estimator-back-btn"
              onClick={goBackFromCalculator}
            >
              ← Back
            </button>
            <button
              type="button"
              className="save-estimate-draft-btn"
              onClick={saveDraftNow}
            >
              Save Draft
            </button>
          </div>
        )}

        {draftSavedMessage && (
          <div className="estimate-draft-saved" role="status" aria-live="polite">
            {draftSavedMessage}
          </div>
        )}

        {customer && (
          <button
            type="button"
            className="customer-pill"
            onClick={editCustomer}
            title="Click to edit customer"
          >
            <div className="customer-avatar" aria-hidden="true">
              {getInitials(customer)}
            </div>

            <div className="customer-info">
              <strong>
                {customer.firstName} {customer.lastName}
              </strong>
              <span>{customer.address}</span>
              <small className="customer-edit-hint">Click to edit</small>
            </div>
          </button>
        )}

        <button type="button" className="estimate-notes-mobile-button" onClick={() => setNotesModalOpen(true)}>
          ✎ Internal Notes{internalNotes.trim() ? ' · View / edit' : ' · Add notes'}
        </button>
        {notesModalOpen && <CrmModal label="Internal Notes" onMouseDown={() => setNotesModalOpen(false)}>
          <div className="estimate-notes-modal">
            <h2>Internal Notes</h2>
            <p>For your team only. Not shown on the customer quote or PDF.</p>
            <textarea aria-label="Internal notes" className="estimate-notes-textarea" value={internalNotes} onChange={handleInternalNotesChange} rows={10} maxLength={10000} />
            <div className="estimate-notes-footer">
              <span>{internalNotes.length.toLocaleString()} / 10,000</span>
              <span>{isEditing ? 'Saved when estimate is updated' : 'Included in your draft'}</span>
            </div>
            <div className="crm-dialog-actions"><button type="button" className="crm-dialog-primary" onClick={() => setNotesModalOpen(false)}>Done</button></div>
          </div>
        </CrmModal>}
        <div className="estimator-main-grid">
        <div className="sub-heading">
          {jobType === "interior" && estimateMethod === "quick" ? (
            <HandymanEstimator
              key={editingQuoteData?.id ? `edit-${editingQuoteData.id}` : "new-interior-quick"}
              customer={customer}
              initialQuote={
                editingQuoteData?.jobType === "interior"
                  ? editingQuoteData
                  : draftData?.jobType === "interior"
                    ? draftData.calculatorData
                    : null
              }
              mode={isEditing && editingQuoteData?.jobType === "interior" ? "edit" : "create"}
              onDraftChange={handleDraftChange}
              internalNotes={internalNotes}
              quoteJobType="interior"
              heading="Interior Painting Estimate"
              itemExample="Walls, ceilings, trim, or complete rooms"
            />
          ) : jobType === "interior" ? (
            <InteriorEstimator
              key={editingQuoteData?.id ? `edit-${editingQuoteData.id}` : "new-interior"}
              customer={customer}
              initialQuote={editingQuoteData}
              initialAreas={interiorInitialAreas}
              initialPricing={interiorInitialPricing}
              initialPaintGrade={interiorInitialPaintGrade}
              draftData={!isEditing && draftData?.jobType === "interior" ? draftData.calculatorData : null}
              onDraftChange={handleDraftChange}
              internalNotes={internalNotes}
            />
          ) : jobType === "exterior" && estimateMethod === "quick" ? (
            <HandymanEstimator
              key={editingQuoteData?.id ? `edit-${editingQuoteData.id}` : "new-exterior-quick"}
              customer={customer}
              initialQuote={
                editingQuoteData?.jobType === "exterior"
                  ? editingQuoteData
                  : draftData?.jobType === "exterior"
                    ? draftData.calculatorData
                    : null
              }
              mode={isEditing && editingQuoteData?.jobType === "exterior" ? "edit" : "create"}
              onDraftChange={handleDraftChange}
              internalNotes={internalNotes}
              quoteJobType="exterior"
              heading="Exterior Painting Estimate"
              itemExample="Siding, trim, doors, or preparation"
            />
          ) : jobType === "exterior" ? (
            <ExteriorEstimator
              key={editingQuoteData?.id ? `edit-${editingQuoteData.id}` : "new-exterior"}
              customer={customer}
              existingQuote={
                editingQuoteData?.jobType === "exterior"
                  ? editingQuoteData
                  : draftData?.jobType === "exterior"
                    ? draftData.calculatorData
                    : null
              }
              mode={
                isEditing && editingQuoteData?.jobType === "exterior" ? "edit" : "create"
              }
              onDraftChange={handleDraftChange}
              internalNotes={internalNotes}
            />
          ) : jobType === "drywall" ? (
            <HandymanEstimator
              key={editingQuoteData?.id ? `edit-${editingQuoteData.id}` : "new-drywall"}
              customer={customer}
              initialQuote={
                editingQuoteData?.jobType === "drywall"
                  ? editingQuoteData
                  : draftData?.jobType === "drywall"
                    ? draftData.calculatorData
                    : null
              }
              mode={isEditing && editingQuoteData?.jobType === "drywall" ? "edit" : "create"}
              onDraftChange={handleDraftChange}
              internalNotes={internalNotes}
              quoteJobType="drywall"
              heading="Drywall Installation / Repair Estimate"
              itemExample="Drywall installation, repairs, finishing, or texture matching"
            />
          ) : (
            <HandymanEstimator
              key={editingQuoteData?.id ? `edit-${editingQuoteData.id}` : `new-${jobType}`}
              quoteJobType={jobType}
              heading={jobType === "general_install" ? "General Install Estimate" : "Multiple Services Estimate"}
              itemExample={jobType === "general_install" ? "Fixture or hardware installation" : "Interior Painting"}
              customer={customer}
              initialQuote={
                editingQuoteData?.jobType === jobType
                  ? editingQuoteData
                  : draftData?.jobType === jobType
                    ? draftData.calculatorData
                    : null
              }
              mode={isEditing && editingQuoteData?.jobType === jobType ? "edit" : "create"}
              onDraftChange={handleDraftChange}
              internalNotes={internalNotes}
            />
          )}
        </div>

        <aside className="estimate-notes-sidebar" aria-labelledby="estimate-notes-title">
          <div className="estimate-notes-sticky">
            <div className="estimate-notes-heading">
              <span className="estimate-notes-icon" aria-hidden="true">✎</span>
              <div>
                <h2 id="estimate-notes-title">Internal Notes</h2>
                <p>For your team only</p>
              </div>
            </div>
            <textarea
              className="estimate-notes-textarea"
              value={internalNotes}
              onChange={handleInternalNotesChange}
              placeholder="Document pricing logic, material choices, labor assumptions, customer requests, measurements, or follow-up items..."
              rows="14"
              maxLength="10000"
            />
            <div className="estimate-notes-footer">
              <span>{internalNotes.length.toLocaleString()} / 10,000</span>
              <span>{isEditing ? "Saved when estimate is updated" : "Included in your draft"}</span>
            </div>
            <div className="estimate-notes-private">
              These notes are not shown on the customer quote or PDF.
            </div>
          </div>
        </aside>
        </div>

        {customerModalOpen && (
          <CrmModal label="Estimate actions"
            className="estimate-customer-modal-backdrop"
            onMouseDown={() => setCustomerModalOpen(false)}
          >
            <div
              className="estimate-customer-modal"
              role="dialog"
              aria-modal="true"
              aria-labelledby="change-estimate-customer-title"
              onMouseDown={(event) => event.stopPropagation()}
            >
              <div className="estimate-customer-modal-head">
                <div>
                  <h2 id="change-estimate-customer-title">Change Customer</h2>
                  <p>Create a new customer or select one already in your CRM.</p>
                </div>
                <button
                  type="button"
                  className="estimate-customer-modal-close"
                  aria-label="Close customer selection"
                  onClick={() => setCustomerModalOpen(false)}
                >
                  ×
                </button>
              </div>
              <div className="estimate-customer-modal-body">
                <StartEstimate initialCustomer={null} onNext={handleCustomerChange} />
              </div>
            </div>
          </CrmModal>
        )}
        </div>
        <div className="jc-panel" role="tabpanel" id="estimate-panel-costs" aria-labelledby="estimate-tab-costs" hidden={estimateTab !== 'costs'}>
          {costsVisited && editingQuoteData?.id && <JobCosts key={editingQuoteData.id} quoteId={editingQuoteData.id} />}
        </div>
      </div>
    </section>
  );
};

export default Estimator;
