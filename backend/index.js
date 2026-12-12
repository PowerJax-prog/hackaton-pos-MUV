
require("dotenv").config();

const express = require("express");
const cors = require("cors");

const app = express();

app.use(cors({
    origin: process.env.FRONTEND_URL || "http://localhost:5173"
}));
app.use(express.json());
app.use("/api/products", require("./routes/products"));

const PORT = process.env.PORT || 3000;

app.get("/api/health", (req, res) => {
    res.json({
        status: "ok",
        message: "API Hackaton POS funcionando"
    });
});

app.listen(PORT, "0.0.0.0", () => {
    console.log(`Servidor escuchando en puerto ${PORT}`);
});