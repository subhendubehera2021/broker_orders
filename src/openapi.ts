import type { SwaggerOptions } from "@fastify/swagger";

const btcBracketEntryRequestExample = {
  product_id: 84,
  product_symbol: "BTCUSD",
  size: 118,
  side: "buy",
  order_type: "limit_order",
  stop_order_type: "stop_loss_order",
  stop_price: "45101",
  stop_trigger_method: "last_traded_price",
  limit_price: "45101",
  bracket_stop_loss_price: "44800",
  bracket_stop_loss_limit_price: "44750",
  bracket_take_profit_price: "47000",
  bracket_take_profit_limit_price: "46900",
  bracket_stop_trigger_method: "last_traded_price",
  time_in_force: "gtc",
  mmp: "disabled",
  post_only: false,
  reduce_only: false,
  client_order_id: "BTC_LONG_001",
  cancel_orders_accepted: false,
};

export const openapiOptions: SwaggerOptions = {
  transformObject: (documentObject) => {
    if (!("openapiObject" in documentObject)) {
      return documentObject.swaggerObject;
    }

    const openapiObject = documentObject.openapiObject;
    const requestBody =
      openapiObject.paths?.["/api/delta-demo/orders/bracket"]?.post?.requestBody;
    if (!requestBody || "$ref" in requestBody) {
      return openapiObject;
    }
    const content = requestBody?.content?.["application/json"];
    if (content) {
      content.example = btcBracketEntryRequestExample;
    }
    return openapiObject;
  },
  openapi: {
    openapi: "3.0.3",
    info: {
      title: "Broker Orders API",
      description:
        "Authentication, account, and order APIs for Kotak Neo, Paytm Money, Delta Exchange Demo, and Delta Exchange production.",
      version: "1.0.0",
    },
    tags: [
      { name: "Health", description: "Service health" },
      { name: "Authentication", description: "Kotak Neo session authentication" },
      { name: "Bharati Kotak Neo", description: "Bharati's isolated Kotak Neo authentication" },
      { name: "Bharati Kotak Neo Orders", description: "Bharati's Kotak Neo order placement" },
      { name: "Paytm Money", description: "Paytm Money authentication and account details" },
      { name: "Fyers", description: "Fyers OAuth authentication" },
      {
        name: "Fyers TV Historical Data",
        description: "Isolated Fyers OAuth session for TV Historical Data",
      },
      { name: "PFyers", description: "Isolated PFyers OAuth authentication and session" },
      { name: "Paytm Money Orders", description: "Paytm Money regular order placement" },
      {
        name: "Delta Exchange Demo Orders",
        description: "Delta Exchange Demo/testnet order placement and management",
      },
      {
        name: "Delta Exchange Production Orders",
        description: "Live order placement through Delta Exchange India's production API",
      },
      { name: "Orders", description: "Kotak Neo order placement" },
      { name: "Market Data", description: "Kotak Neo market data APIs" },
    ],
    components: {
      securitySchemes: {
        AppApiKey: {
          type: "apiKey",
          in: "header",
          name: "x-api-key",
        },
      },
    },
  },
};
