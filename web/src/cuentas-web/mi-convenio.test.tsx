/** HU-34, HU-46 y HU-47 (CC-25): cuenta del convenio en la web (marco del portal) y registro público de la empresa. */

import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { render } from "@testing-library/react";
import { createMemoryRouter } from "react-router";
import { describe, expect, it, vi } from "vitest";
import { App } from "../App";
import { crearEntorno, crearLocks } from "../pruebas/entornoFalso";
import { montarPanel } from "../pruebas/montar";
import {
  EMPRESA_PORTAL,
  ServidorPortalFalso,
} from "../pruebas/servidorPortalFalso";
import type {
  Respuesta,
  ServidorAuthFalso,
} from "../pruebas/servidorAuthFalso";
import { crearRutas } from "../rutas/tabla";
import {
  elegirSugerencia,
  MAPA_CIUDAD,
  pines,
  simularSugerencias,
} from "../pruebas/mapa";

const CONVENIO = {
  id: 9,
  cliente_nombre: "Minera Norte",
  cliente_rut: "76543210-3",
  direccion: "Av. Apoquindo 3000",
  encargado_nombre: "Clara Cliente",
  encargado_telefono: "+56900008001",
  estado: "APROBADO",
  motivo_rechazo: null,
  empresa: "Transportes Andes Demo SpA",
  empresa_slug: "transportes-andes",
};

function instalar(
  auth: ServidorAuthFalso,
  convenio: Record<string, unknown>,
  central = {
    telefono: null as string | null,
    whatsapp: null as string | null,
  },
) {
  const anterior = auth.api;
  const recibidas: unknown[] = [];
  auth.api = async (peticion: Request, url: URL): Promise<Respuesta> => {
    if (url.pathname === "/api/mi-convenio/")
      return { estado: 200, cuerpo: convenio };
    if (url.pathname === "/api/mi-convenio/reservas/") {
      return {
        estado: 200,
        cuerpo: {
          count: 1,
          next: null,
          previous: null,
          results: [
            {
              id: 3,
              estado: "SOLICITADO",
              estado_texto: "Solicitado",
              pasajero: "Pedro Pasajero",
              sentido: "URBANO",
              origen_dir: "A",
              destino_dir: "B",
              recogida_en: "2030-10-30T17:00:00Z",
              // DC-103: con el interruptor de la empresa, el precio de cada viaje.
              precio: { tipo: "POR_CONFIRMAR", total: null, tarifa: null, nombre: "", lineas: [], nota: "Te informaremos el monto." },
            },
          ],
        },
      };
    }
    if (url.pathname === "/api/portal/transportes-andes/")
      return { estado: 200, cuerpo: { ...EMPRESA_PORTAL, central } };
    if (url.pathname === "/api/mi-convenio/solicitudes/") {
      const cuerpo = (await peticion.json()) as {
        vehiculos?: string;
        acompanantes?: unknown[];
      };
      recibidas.push(cuerpo);
      const viajes =
        cuerpo.vehiculos === "SEPARADOS"
          ? 1 + (cuerpo.acompanantes?.length ?? 0)
          : 1;
      return {
        estado: 201,
        cuerpo: {
          estado: "SOLICITADO",
          recogida_en: "2026-10-30T17:00:00Z",
          expira_en: null,
          viajes,
          mensaje: "Recibimos la solicitud.",
          precio: { tipo: "ESTIMADO", total: null, tarifa: "$1.500 + $700 por km", nombre: "Regla general", lineas: [], nota: "El monto final se calcula al terminar el viaje." },
        },
      };
    }
    return anterior!(peticion, url);
  };
  return recibidas;
}

describe("cuenta del convenio (HU-46)", () => {
  it("en revisión: tarjeta con la insignia, sin formulario y con el contacto de la central", async () => {
    const { servidor } = montarPanel("/mi-convenio", {
      email: "convenio@andes.example",
    });
    instalar(
      servidor,
      { ...CONVENIO, estado: "EN_REVISION" },
      { telefono: "+56999900001", whatsapp: null },
    );
    expect(
      await screen.findByText(/Tu registro está en revisión/),
    ).toBeInTheDocument();
    expect(screen.getByText("En revisión")).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /Siguiente: quién viaja/ }),
    ).not.toBeInTheDocument();
    // HU-49 (DC-80): sin WhatsApp propio, el botón usa el teléfono de la central.
    expect(
      await screen.findByRole("link", { name: "WhatsApp de la central" }),
    ).toHaveAttribute("href", "https://wa.me/56999900001");
  });

  it("rechazado: insignia y motivo", async () => {
    const { servidor } = montarPanel("/mi-convenio", {
      email: "convenio@andes.example",
    });
    instalar(servidor, {
      ...CONVENIO,
      estado: "RECHAZADO",
      motivo_rechazo: "RUT no corresponde",
    });
    expect(
      await screen.findByText("Motivo: RUT no corresponde"),
    ).toBeInTheDocument();
    expect(screen.getByText("Rechazado")).toBeInTheDocument();
  });

  it("usa el marco del portal (sin el menú del panel), enlaza viajes/privacidad y nada de WhatsApp en el pedido", async () => {
    const { servidor } = montarPanel("/mi-convenio", {
      email: "convenio@andes.example",
    });
    instalar(servidor, CONVENIO);
    expect(
      await screen.findByRole("heading", {
        name: "¿A dónde llevamos a tu equipo?",
      }),
    ).toBeInTheDocument();
    const principal = screen.getByRole("navigation", { name: "Principal" });
    expect(
      within(principal).getByRole("link", { name: "Viajes del convenio" }),
    ).toHaveAttribute("href", "/mi-convenio/viajes");
    expect(
      within(screen.getByRole("main")).getByRole("link", {
        name: "Viajes del convenio",
      }),
    ).toHaveAttribute("href", "/mi-convenio/viajes");
    expect(
      within(screen.getByRole("contentinfo")).getByRole("link", {
        name: "Aviso de privacidad",
      }),
    ).toHaveAttribute("href", "/solicitar/transportes-andes/privacidad");
    expect(screen.queryByText(/WhatsApp/)).not.toBeInTheDocument();
  });

  async function hastaQuienViaja() {
    await userEvent.click(
      await screen.findByRole("tab", { name: "En la ciudad" }),
    );
    await userEvent.type(
      await screen.findByLabelText("Origen"),
      "Av. Providencia 1208",
    );
    await userEvent.type(screen.getByLabelText("Destino"), "Plaza de Armas");
    await userEvent.click(
      screen.getByRole("button", { name: "Siguiente: quién viaja" }),
    );
    expect(
      await screen.findByRole("heading", { name: "Quién viaja" }),
    ).toBeInTheDocument();
  }

  async function quienPide() {
    await userEvent.type(screen.getByLabelText("Tu nombre"), "Clara Cliente");
    await userEvent.type(screen.getByLabelText("Tu teléfono"), "+56900008001");
  }

  it("pide para sí: quién pide, sin declaración y pedido recibido", async () => {
    const { servidor } = montarPanel("/mi-convenio", {
      email: "convenio@andes.example",
    });
    const recibidas = instalar(servidor, CONVENIO);
    await hastaQuienViaja();
    // HU-47: el número de pasajeros sale de quién viaja, no del formulario del viaje.
    expect(screen.queryByText(/Declaro que informé/)).not.toBeInTheDocument();
    await userEvent.click(
      screen.getByRole("button", { name: "Confirmar pedido" }),
    );
    expect(screen.getByLabelText("Tu nombre")).toHaveAccessibleDescription(
      "Escribe tu nombre.",
    );
    expect(recibidas).toHaveLength(0);
    await quienPide();
    await userEvent.click(
      screen.getByRole("button", { name: "Confirmar pedido" }),
    );
    expect(
      await screen.findByRole("heading", {
        name: "¡Listo! Recibimos el pedido",
      }),
    ).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Precio estimado" })).toHaveTextContent("$1.500 + $700 por km");
    expect(recibidas[0]).toMatchObject({
      nombre: "Clara Cliente",
      telefono: "+56900008001",
      para: "MI",
      acompanantes: [],
      vehiculos: "MISMO",
      sentido: "URBANO",
    });
    expect(recibidas[0]).not.toHaveProperty("acepta_whatsapp");
    expect(recibidas[0]).not.toHaveProperty("pase");
    expect(
      screen.getByRole("link", { name: "Ver los viajes del convenio" }),
    ).toHaveAttribute("href", "/mi-convenio/viajes");
  });

  it("CP-67: para otra persona con un acompañante en el mismo vehículo, con la declaración", async () => {
    const { servidor } = montarPanel("/mi-convenio", {
      email: "convenio@andes.example",
    });
    const recibidas = instalar(servidor, CONVENIO);
    await hastaQuienViaja();
    await quienPide();
    await userEvent.click(
      screen.getByRole("radio", { name: "Para otra persona" }),
    );
    const pasajero = screen
      .getByRole("heading", { name: "Pasajero" })
      .closest("section")!;
    await userEvent.type(
      within(pasajero).getByLabelText("Nombre y apellido"),
      "Inés Invitada",
    );
    await userEvent.type(within(pasajero).getByLabelText("Cargo"), "Gerente");
    await userEvent.type(
      within(pasajero).getByLabelText("Teléfono"),
      "+56900008010",
    );
    await userEvent.click(screen.getByRole("radio", { name: "Acompañado" }));
    const acompanante = screen
      .getByRole("heading", { name: "Acompañante 1" })
      .closest("section")!;
    await userEvent.type(
      within(acompanante).getByLabelText("Nombre y apellido"),
      "Ana Acompañante",
    );
    await userEvent.type(
      within(acompanante).getByLabelText("Cargo"),
      "Analista",
    );
    await userEvent.click(
      screen.getByRole("button", { name: "Confirmar pedido" }),
    );
    expect(
      screen.getByText("Declara que informaste a las personas que viajan."),
    ).toBeInTheDocument();
    expect(recibidas).toHaveLength(0);
    await userEvent.click(
      screen.getByLabelText(/Declaro que informé a las personas que viajan/),
    );
    await userEvent.click(
      screen.getByRole("button", { name: "Confirmar pedido" }),
    );
    expect(
      await screen.findByRole("heading", {
        name: "¡Listo! Recibimos el pedido",
      }),
    ).toBeInTheDocument();
    expect(recibidas[0]).toMatchObject({
      nombre: "Clara Cliente",
      para: "OTRO",
      pasajero_nombre: "Inés Invitada",
      pasajero_cargo: "Gerente",
      vehiculos: "MISMO",
      acompanantes: [
        {
          nombre: "Ana Acompañante",
          cargo: "Analista",
          telefono: "",
          correo: "",
        },
      ],
      declara_informados: true,
    });
  });

  it("CP-68: vehículos separados exige el teléfono de cada persona y muestra cuántos viajes quedaron", async () => {
    const { servidor } = montarPanel("/mi-convenio", {
      email: "convenio@andes.example",
    });
    const recibidas = instalar(servidor, CONVENIO);
    await hastaQuienViaja();
    await quienPide();
    await userEvent.click(screen.getByRole("radio", { name: "Acompañado" }));
    await userEvent.click(
      screen.getByRole("radio", { name: "Vehículos separados" }),
    );
    expect(
      screen.getByText(/Todos quedan solicitados de inmediato/),
    ).toBeInTheDocument();
    const acompanante = screen
      .getByRole("heading", { name: "Acompañante 1" })
      .closest("section")!;
    await userEvent.type(
      within(acompanante).getByLabelText("Nombre y apellido"),
      "Ana Acompañante",
    );
    await userEvent.type(
      within(acompanante).getByLabelText("Cargo"),
      "Analista",
    );
    await userEvent.click(
      screen.getByLabelText(/Declaro que informé a las personas que viajan/),
    );
    await userEvent.click(
      screen.getByRole("button", { name: "Confirmar pedido" }),
    );
    expect(
      within(acompanante).getByLabelText("Teléfono"),
    ).toHaveAccessibleDescription(/Escribe el teléfono/);
    expect(recibidas).toHaveLength(0);
    await userEvent.type(
      within(acompanante).getByLabelText("Teléfono"),
      "+56900008021",
    );
    await userEvent.click(
      screen.getByRole("button", { name: "Confirmar pedido" }),
    );
    expect(
      await screen.findByRole("heading", {
        name: "¡Listo! Recibimos 2 viajes",
      }),
    ).toBeInTheDocument();
    expect(recibidas[0]).toMatchObject({
      vehiculos: "SEPARADOS",
      acompanantes: [{ nombre: "Ana Acompañante", telefono: "+56900008021" }],
    });
  });

  it("viajes del convenio: tarjetas con el pasajero, la insignia y el número", async () => {
    const { servidor } = montarPanel("/mi-convenio/viajes", {
      email: "convenio@andes.example",
    });
    instalar(servidor, CONVENIO);
    const proximos = await screen.findByRole("region", { name: "Próximos" });
    expect(within(proximos).getByText("A → B")).toBeInTheDocument();
    expect(
      within(proximos).getByText(/Pedro Pasajero · .* · N\.º 3/),
    ).toBeInTheDocument();
    expect(
      within(proximos).getByText("Buscando conductor"),
    ).toBeInTheDocument();
    expect(within(proximos).getByRole("region", { name: "Precio por confirmar" })).toBeInTheDocument();
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
  });

  it("otro rol no entra a la cuenta del convenio", async () => {
    const { router } = montarPanel("/mi-convenio", {
      email: "pasajero@andes.example",
    });
    await waitFor(() => expect(router.state.location.pathname).toBe("/pedir"));
  });
});

describe("registro de empresa en el portal", () => {
  function montarRegistro() {
    const servidor = new ServidorPortalFalso();
    const { entorno } = crearEntorno({
      servidor,
      locks: crearLocks(),
      ahora: servidor.ahora,
    });
    const rutas = crearRutas();
    const router = createMemoryRouter(rutas, {
      initialEntries: ["/solicitar/transportes-andes/registro-empresa"],
    });
    render(<App entorno={entorno} rutas={rutas} router={router} />);
    return servidor;
  }

  const llenar = async (cambios: Record<string, string> = {}) => {
    const valores: Record<string, string> = {
      "Razón social": "Constructora Sintética SpA",
      "RUT de la empresa": "76543210-3",
      Dirección: "Av. Apoquindo 3000",
      "Nombre del encargado": "Elena Encargada",
      "Correo del encargado": "elena@constructora.example",
      "Teléfono del encargado": "+56900008001",
      Contraseña: "Clave-Sintetica-2026",
      ...cambios,
    };
    for (const [etiqueta, valor] of Object.entries(valores)) {
      if (valor)
        await userEvent.type(await screen.findByLabelText(etiqueta), valor);
    }
  };

  it("envía y queda en revisión", async () => {
    const servidor = montarRegistro();
    await llenar();
    await userEvent.click(
      screen.getByRole("button", { name: "Registrar empresa" }),
    );
    expect(
      await screen.findByRole("heading", { name: "Registro recibido" }),
    ).toBeInTheDocument();
    expect(servidor.registros[0]).toMatchObject({
      cliente_nombre: "Constructora Sintética SpA",
      email: "elena@constructora.example",
      sitio_web: "",
    });
  });

  it("valida antes de enviar", async () => {
    const servidor = montarRegistro();
    await llenar({
      "Correo del encargado": "no-es-correo",
      Contraseña: "corta",
    });
    await userEvent.click(
      screen.getByRole("button", { name: "Registrar empresa" }),
    );
    expect(screen.getByText("Ingresa un correo válido.")).toBeInTheDocument();
    expect(screen.getByText("Mínimo 10 caracteres.")).toBeInTheDocument();
    await waitFor(() =>
      expect(screen.getByLabelText("Correo del encargado")).toHaveFocus(),
    );
    expect(servidor.registros).toEqual([]);
  });

  it("un error del servidor queda en su campo", async () => {
    const servidor = montarRegistro();
    servidor.siguiente({
      estado: 400,
      cuerpo: { email: ["No se pudo registrar con ese correo."] },
    });
    await llenar();
    await userEvent.click(
      screen.getByRole("button", { name: "Registrar empresa" }),
    );
    await waitFor(() =>
      expect(
        screen.getByText("No se pudo registrar con ese correo."),
      ).toBeInTheDocument(),
    );
  });

  it("ofrece volver a ingresar o crear cuenta personal (CC-20)", async () => {
    montarRegistro();
    expect(
      await screen.findByRole("heading", {
        level: 1,
        name: "Registrar mi empresa",
      }),
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Ingresar" })).toHaveAttribute(
      "href",
      "/solicitar/transportes-andes/ingresar",
    );
    expect(
      screen.getByRole("link", { name: "Crear cuenta personal" }),
    ).toHaveAttribute("href", "/solicitar/transportes-andes/cuenta");
  });
});

describe("HU-71 · mapa en «Mi convenio»", () => {
  it("muestra el punto elegido bajo las direcciones", async () => {
    simularSugerencias();
    const { servidor } = montarPanel("/mi-convenio", {
      email: "convenio@andes.example",
    });
    instalar(servidor, CONVENIO);
    await userEvent.click(
      await screen.findByRole("tab", { name: "En la ciudad" }),
    );
    await elegirSugerencia(
      await screen.findByRole("combobox", { name: "Destino" }),
      1,
    );
    expect(pines(MAPA_CIUDAD)).toEqual(["Destino"]);
    vi.unstubAllGlobals();
  });
});
