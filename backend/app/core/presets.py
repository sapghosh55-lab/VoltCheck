"""Reference EV specifications formatted using the unified `VehicleSpecs` contract."""

from typing import Literal

from pydantic import ConfigDict, Field

from app.schemas.battery import VehicleSpecs

RangeStandard = Literal["WLTP", "EPA"]


class EVPreset(VehicleSpecs):
    """Immutable reference preset extending `VehicleSpecs` with catalog metadata."""

    model_config = ConfigDict(frozen=True)

    vehicle_id: str = Field(..., description="Unique vehicle preset identifier")
    make: str
    model: str
    variant: str
    range_standard: RangeStandard
    estimated_replacement_cost_usd: int = Field(
        ..., gt=0, description="Estimated out-of-warranty battery pack replacement cost in USD"
    )


EV_PRESETS: dict[str, EVPreset] = {
    "tata_nexon_ev_lr": EVPreset(
        vehicle_id="tata_nexon_ev_lr",
        name="Tata Nexon EV LR (40.5 kWh)",
        make="Tata",
        model="Nexon EV",
        variant="LR 40.5 kWh",
        chemistry="LFP",
        nominal_kwh=40.5,
        # ARAI/MIDC rating is 465 km; normalized WLTP-equivalent benchmark is ~350 km.
        rated_range_km=350.0,
        range_standard="WLTP",
        pack_replacement_cost=700_000.0,
        estimated_replacement_cost_usd=8_400,
    ),
    "mg_zs_ev": EVPreset(
        vehicle_id="mg_zs_ev",
        name="MG ZS EV (50.3 kWh)",
        make="MG",
        model="ZS EV",
        variant="50.3 kWh",
        chemistry="LFP",
        nominal_kwh=50.3,
        rated_range_km=440.0,
        range_standard="WLTP",
        pack_replacement_cost=950_000.0,
        estimated_replacement_cost_usd=11_400,
    ),
    "hyundai_ioniq_5": EVPreset(
        vehicle_id="hyundai_ioniq_5",
        name="Hyundai Ioniq 5 (72.6 kWh)",
        make="Hyundai",
        model="Ioniq 5",
        variant="72.6 kWh RWD",
        chemistry="NMC",
        nominal_kwh=72.6,
        rated_range_km=481.0,
        range_standard="WLTP",
        pack_replacement_cost=1_650_000.0,
        estimated_replacement_cost_usd=19_800,
    ),
    "tesla_model_3_rwd": EVPreset(
        vehicle_id="tesla_model_3_rwd",
        name="Tesla Model 3 RWD (60 kWh)",
        make="Tesla",
        model="Model 3",
        variant="RWD 60 kWh",
        chemistry="LFP",
        nominal_kwh=60.0,
        rated_range_km=438.0,
        range_standard="EPA",
        pack_replacement_cost=1_250_000.0,
        estimated_replacement_cost_usd=15_000,
    ),
    "mahindra_xuv400_el": EVPreset(
        vehicle_id="mahindra_xuv400_el",
        name="Mahindra XUV400 EL (39.4 kWh)",
        make="Mahindra",
        model="XUV400",
        variant="EL 39.4 kWh",
        chemistry="NMC",
        nominal_kwh=39.4,
        # MIDC rating is 456 km; normalized WLTP-equivalent benchmark is ~345 km.
        rated_range_km=345.0,
        range_standard="WLTP",
        pack_replacement_cost=680_000.0,
        estimated_replacement_cost_usd=8_150,
    ),
}


def get_ev_preset(vehicle_id: str) -> EVPreset:
    """Fetch a preset by `vehicle_id`, raising KeyError if unknown."""
    return EV_PRESETS[vehicle_id]


def list_ev_presets() -> list[EVPreset]:
    """Return all supported EV presets formatted using `VehicleSpecs`."""
    return list(EV_PRESETS.values())
