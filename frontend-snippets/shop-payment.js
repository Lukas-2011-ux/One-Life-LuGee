// Add this to your existing ONE LIFE JavaScript.
// Replace getOneLifeAuthToken() with your existing login/session token function.

const ONE_LIFE_PAYMENT_API = "https://YOUR-BACKEND.onrender.com";

async function getOneLifeAuthToken() {
  // TODO: Return the JWT issued by your existing ONE LIFE login system.
  // Never put a secret signing key in browser JavaScript.
  throw new Error("Connect getOneLifeAuthToken() to your existing login system.");
}

async function startOneLifeCheckout(endpoint, body) {
  const token = await getOneLifeAuthToken();

  const response = await fetch(`${ONE_LIFE_PAYMENT_API}${endpoint}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Authorization": `Bearer ${token}`
    },
    body: JSON.stringify(body)
  });

  const result = await response.json();
  if (!response.ok) throw new Error(result.error || "Betaling mislukt.");

  window.location.href = result.checkoutUrl;
}

function buyOneLifeProduct(productId) {
  return startOneLifeCheckout("/api/checkout/product", { productId })
    .catch(error => alert(error.message));
}

function buyFloorCheckpoint(floor) {
  const floorNumber = Number(floor);
  if (!Number.isSafeInteger(floorNumber) || floorNumber < 1) {
    alert("Vul een geldig floorcheckpoint in.");
    return;
  }

  const price = (floorNumber * 0.5).toFixed(2);
  const confirmed = confirm(
    `Floor ${floorNumber} checkpoint kopen voor €${price}?`
  );
  if (!confirmed) return;

  return startOneLifeCheckout("/api/checkout/checkpoint", {
    floor: floorNumber
  }).catch(error => alert(error.message));
}

// Example buttons in your existing HTML:
// <button onclick="buyOneLifeProduct('coins_25k')">25.000 Coins - €1,99</button>
// <button onclick="buyOneLifeProduct('gems_500')">500 Gems - €2,99</button>
// <button onclick="buyOneLifeProduct('premium_skin')">Premium Skin - €3,99</button>
// <button onclick="buyOneLifeProduct('vip')">VIP - €5,99</button>
// <button onclick="buyFloorCheckpoint(20)">Buy Floor 20 checkpoint - €10,00</button>
