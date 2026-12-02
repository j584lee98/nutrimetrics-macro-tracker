const originalFetch = globalThis.fetch;
const searchAttempts = new Map();
const detailAttempts = new Map();

globalThis.fetch = async (input, init) => {
  const url = new URL(typeof input === "string" || input instanceof URL ? input : input.url);
  if (url.origin !== "https://api.nal.usda.gov") {
    return originalFetch(input, init);
  }
  if (new Headers(init.headers).get("X-Api-Key") !== "test-usda-key" || url.searchParams.has("api_key")) {
    return new Response("Unexpected API key", { status: 403 });
  }
  if (url.pathname.startsWith("/fdc/v1/food/")) {
    const id = Number(url.pathname.split("/").pop());
    const attempts = (detailAttempts.get(id) ?? 0) + 1;
    detailAttempts.set(id, attempts);
    if (id === 909 && attempts === 1) {
      throw new TypeError("fetch failed", { cause: Object.assign(new Error("DNS lookup failed"), { code: "EAI_AGAIN" }) });
    }
    if ([124, 125, 126].includes(id)) {
      if (id === 125 && attempts > 1) return new Response("", { status: 404 });
      return Response.json({
        fdcId: id,
        description: id === 124 ? "Refreshable apple" : id === 125 ? "Unavailable refresh" : "Changing basis",
        dataType: id === 126 && attempts > 1 ? "Branded" : "Foundation",
        ...(id === 126 && attempts > 1 ? { servingSize: 100, servingSizeUnit: "ml" } : {}),
        foodNutrients: [
          { nutrient: { id: 1003, name: "Protein", unitName: "G" }, amount: attempts > 1 ? 7 : 2 },
          ...(id === 124 && attempts === 1
            ? [{ nutrient: { id: 1005, name: "Carbohydrates", unitName: "G" }, amount: 3 }]
            : [{ nutrient: { id: 1004, name: "Fat", unitName: "G" }, amount: 1 }]),
        ],
      });
    }
    if (![123, 456, 789, 909].includes(id)) return new Response("", { status: 404 });
    return Response.json({
      fdcId: id,
      description: id === 123 ? "Test apple" : id === 456 ? "Test drink" : "Unknown basis",
      dataType: id === 123 ? "Foundation" : "Branded",
      ...(id === 456 ? { servingSize: 250, servingSizeUnit: "ml" } : {}),
      foodPortions: id === 123 ? [{ amount: 1, measureUnit: { name: "apple" }, gramWeight: 150 }] : [],
      foodNutrients: [
        { nutrient: { id: 1003, name: "Protein", unitName: "G" }, amount: id === 123 ? 2 : 1 },
        ...(id === 123 ? [{ nutrient: { id: 1004, name: "Fat", unitName: "G" }, amount: 0,
          foodNutrientDerivation: { description: "Calculated from a less than value" } },
          { nutrient: { id: 1087, name: "Calcium", unitName: "MG" }, amount: 10 },
          { nutrient: { id: 1079, name: "Fiber, total dietary", unitName: "G" }, amount: 2 },
          { nutrient: { id: 1258, name: "Fatty acids, total saturated", unitName: "G" }, amount: 0.5 },
          { nutrient: { id: 1109, name: "Vitamin E (alpha-tocopherol)", unitName: "MG" }, amount: 0.18 },
          { nutrient: { id: 1242, name: "Vitamin E, added", unitName: "MG" }, amount: 9 },
          { nutrient: { id: 1106, name: "Vitamin A, RAE", unitName: "UG" }, amount: 3 },
          { nutrient: { id: 1227, name: "Serine", unitName: "G" }, amount: 1 }] : []),
        ...(id === 456 ? [{ nutrient: { id: 1104, name: "Vitamin A, IU", unitName: "IU" }, amount: 206 }] : []),
      ],
    });
  }
  if (url.pathname !== "/fdc/v1/foods/search") return new Response("", { status: 404 });
  const request = JSON.parse(init.body);
  const attempts = (searchAttempts.get(request.query) ?? 0) + 1;
  searchAttempts.set(request.query, attempts);
  const allowedTypes = ["Foundation", "SR Legacy", "Survey (FNDDS)", "Branded"];
  if (!Array.isArray(request.dataType) || request.dataType.length === 0 ||
      request.dataType.some((type) => !allowedTypes.includes(type))) {
    return new Response("Invalid food type filter", { status: 400 });
  }
  if (request.requireAllWords !== true) return new Response("Require all words must be enabled", { status: 400 });
  if (request.query === "greek yogurt nonfat plain") {
    const counts = { Foundation: 1, "SR Legacy": 2, "Survey (FNDDS)": 1, Branded: 126 };
    const totalHits = request.dataType.reduce((total, type) => total + counts[type], 0);
    return Response.json({
      totalHits, currentPage: request.pageNumber, totalPages: Math.ceil(totalHits / request.pageSize),
      foods: [{ fdcId: 330137, description: "Yogurt, Greek, plain, nonfat", dataType: request.dataType[0], foodNutrients: [] }],
    });
  }
  if (request.query === "filter check") {
    return Response.json({
      totalHits: request.dataType.length,
      currentPage: request.pageNumber,
      totalPages: 1,
      foods: request.dataType.map((type, index) => ({
        fdcId: 10000 + index, description: `${type} result`, dataType: type, foodNutrients: [],
      })),
    });
  }
  if (request.query === "retry network" && attempts < 3) {
    throw new TypeError("fetch failed", { cause: Object.assign(new Error("DNS lookup failed"), { code: "EAI_AGAIN" }) });
  }
  if (request.query === "persistent network" && attempts <= 3) {
    throw new TypeError("fetch failed", { cause: Object.assign(new Error("DNS lookup failed"), { code: "ENOTFOUND" }) });
  }
  if (request.query === "retry unavailable" && attempts === 1) return new Response("", { status: 503 });
  if (request.query === "rate limit" && attempts === 1) return new Response("", { status: 429 });
  if (request.query === "test apple") return new Response("", { status: 429 });
  if (request.query === "bad key" && attempts === 1) return new Response("", { status: 403 });
  if (request.query === "page error" && request.pageNumber === 2) return new Response("", { status: 429 });
  if (request.query === "bad response") return Response.json({ foods: "invalid" });
  if (request.query === "RAW + Brocc") return Response.json({
    totalHits: 1, currentPage: 1, totalPages: 1,
    foods: [{ fdcId: 999, description: "Cheese", dataType: "Foundation", foodNutrients: [] }],
  });
  if (request.query === "egg") return Response.json({
    totalHits: 1, currentPage: 1, totalPages: 1,
    foods: [{ fdcId: 999, description: "Cheese", foodCategory: "Dairy and Egg Products", dataType: "Foundation", foodNutrients: [] }],
  });
  if (request.query === "no results") {
    return Response.json({ totalHits: 0, currentPage: 1, totalPages: 0, foods: [] });
  }
  return Response.json({
    totalHits: 21,
    currentPage: request.pageNumber,
    totalPages: 2,
    foods: [{
      fdcId: request.pageNumber === 1 ? 123 : 456,
      description: request.pageNumber === 1 ? "Test apple" : "Test pear",
      dataType: "Foundation",
      foodNutrients: [
        { nutrientId: 1003, nutrientName: "Protein", unitName: "G", value: 0.26 },
        { nutrientId: 1004, nutrientName: "Fat", unitName: "G", value: 0, derivationDescription: "Calculated from a less than value per serving size measure" },
        { nutrientId: 1005, nutrientName: "Unavailable", unitName: "G" },
      ],
    }],
  });
};
