const paintingServices = {
  interior: {
    heroDescription: 'Our interior painters refresh walls, ceilings, doors, and trim with careful preparation and clean edges. From a single room to whole-home interior house painting, we protect your space and keep the work area tidy.',
    label: 'Interior', image: '/images/services/interior-painting-project-800.webp',
    imageSrcSet: '/images/services/interior-painting-project-480.webp 480w, /images/services/interior-painting-project-800.webp 800w', imageWidth: 800, imageHeight: 560,
    description: 'Refresh walls, ceilings, trim, and accent walls with careful preparation, clean edges, and a finish that suits your home.',
    items: ['Walls & ceilings', 'Trim, baseboards & crown molding', 'Doors & door frames', 'Window frames & sills', 'Cabinet & built-in refinishing', 'Closets & pantry interiors', 'Accent walls & color blocking', 'Popcorn and texture removal & repainting'],
    preparation: 'We discuss the rooms and surfaces you want painted, protect floors and furnishings, and identify patching, sanding, and priming needs before painting begins.',
    finish: 'We help you consider colors and sheens for the way each room is used, then review the completed work with you and clean the work area.',
    questions: [
      ['What should I move before interior painting?', 'We will discuss furniture, wall decorations, and access during the estimate. Please put away valuables and fragile items; we will agree on how larger furnishings and floors will be protected.'],
      ['Can you repair damaged walls before painting?', 'Yes. Tell us about cracks, holes, or texture problems so we can include the appropriate drywall preparation in your estimate.'],
      ['Can we paint just one room or selected surfaces?', 'Yes. Your estimate can cover selected rooms, walls, ceilings, doors, or trim. Cabinet refinishing and texture removal are discussed separately so the preparation is clear.']
    ]
  },
  exterior: {
    heroDescription: 'Our exterior painters handle house painting and repainting for stucco, siding, trim, and garage doors. We prepare each surface and use weather-appropriate coatings to refresh your home’s curb appeal.',
    label: 'Exterior', image: '/images/services/exterior-painting-project-1200.webp',
    imageSrcSet: '/images/services/exterior-painting-project-480.webp 480w, /images/services/exterior-painting-project-800.webp 800w, /images/services/exterior-painting-project-1200.webp 1200w', imageWidth: 1200, imageHeight: 822,
    description: 'Refresh your home’s exterior with thorough surface preparation, weather-appropriate coatings, and attention to the details that shape its curb appeal.',
    items: ['Siding: vinyl, wood, fiber cement & stucco', 'Fascia, soffits & eaves', 'Trim, shutters & window casings', 'Decks, patios & fences: painting or staining', 'Garage doors & carports', 'Porches & railings', 'Stucco & brick painting', 'Pressure washing & surface preparation'],
    preparation: 'We inspect the surfaces, discuss washing and repairs, and identify loose coatings and areas that need priming. We also plan protection for nearby plants, walkways, and windows.',
    finish: 'We choose coatings appropriate to your surfaces and plan around weather and drying conditions. A final walkthrough gives us a chance to review the finish and cleanup together.',
    questions: [
      ['How does Florida weather affect exterior painting?', 'Rain, humidity, and surface temperature affect preparation and drying. We plan work around suitable conditions and discuss weather-related schedule changes with you.'],
      ['Do you prepare stucco and previously painted surfaces?', 'Yes. We assess cleaning, loose paint, surface defects, and priming needs during the estimate. Repairs and any underlying moisture concerns should be addressed before coating.'],
      ['Can you help with HOA color requirements?', 'We can discuss your preferred colors and finishes. If your community requires approval, arrange that approval before work begins and share the approved selections with us.']
    ]
  }
};
module.exports = { paintingServices };
