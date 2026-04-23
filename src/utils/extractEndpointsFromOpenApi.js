// Utility function to extract endpoints from OpenAPI JSON
// Returns an array of { path, methods }

function extractEndpointsFromOpenApi(openApiJson) {
  if (!openApiJson || !openApiJson.paths) return [];
  const endpoints = [];
  Object.entries(openApiJson.paths).forEach(([path, methodsObj]) => {
    const methods = Object.keys(methodsObj);
    endpoints.push({ path, methods });
  });
  return endpoints;
}

export default extractEndpointsFromOpenApi;
