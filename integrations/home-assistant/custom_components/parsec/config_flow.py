"""Set up Parsec with its address and a personal API token (Account → API and Claude in Parsec)."""

from __future__ import annotations

from collections.abc import Mapping
from typing import Any
from urllib.parse import urlparse

import voluptuous as vol

from homeassistant.config_entries import ConfigFlow, ConfigFlowResult
from homeassistant.helpers.aiohttp_client import async_get_clientsession
from homeassistant.helpers.selector import TextSelector, TextSelectorConfig, TextSelectorType

from .api import ParsecApi, ParsecAuthError, ParsecError
from .const import CONF_TOKEN, CONF_URL, DOMAIN

_TOKEN = TextSelector(TextSelectorConfig(type=TextSelectorType.PASSWORD))


def _clean(url: str) -> str | None:
    url = url.strip().rstrip("/")
    if "://" not in url:
        url = f"https://{url}"
    parsed = urlparse(url)
    if parsed.scheme not in ("http", "https") or not parsed.netloc:
        return None
    return f"{parsed.scheme}://{parsed.netloc}{parsed.path}".rstrip("/")


class ParsecConfigFlow(ConfigFlow, domain=DOMAIN):
    VERSION = 1

    async def _check(self, url: str, token: str) -> tuple[str | None, int]:
        """An error key for the form, or None, and how many printers the token sees."""
        try:
            printers = await ParsecApi(async_get_clientsession(self.hass), url, token).printers_live()
        except ParsecAuthError:
            return "invalid_auth", 0
        except ParsecError:
            return "cannot_connect", 0
        return None, len(printers)

    async def async_step_user(self, user_input: dict[str, Any] | None = None) -> ConfigFlowResult:
        errors: dict[str, str] = {}
        if user_input is not None:
            url = _clean(user_input[CONF_URL])
            if not url:
                errors[CONF_URL] = "invalid_url"
            else:
                await self.async_set_unique_id(url)
                self._abort_if_unique_id_configured()
                error, _count = await self._check(url, user_input[CONF_TOKEN])
                if error:
                    errors["base"] = error
                else:
                    return self.async_create_entry(
                        title=urlparse(url).netloc,
                        data={CONF_URL: url, CONF_TOKEN: user_input[CONF_TOKEN]},
                    )
        return self.async_show_form(
            step_id="user",
            data_schema=vol.Schema(
                {
                    vol.Required(CONF_URL, default=(user_input or {}).get(CONF_URL, "")): str,
                    vol.Required(CONF_TOKEN): _TOKEN,
                }
            ),
            errors=errors,
        )

    async def async_step_reauth(self, entry_data: Mapping[str, Any]) -> ConfigFlowResult:
        return await self.async_step_reauth_confirm()

    async def async_step_reauth_confirm(self, user_input: dict[str, Any] | None = None) -> ConfigFlowResult:
        entry = self._get_reauth_entry()
        errors: dict[str, str] = {}
        if user_input is not None:
            error, _count = await self._check(entry.data[CONF_URL], user_input[CONF_TOKEN])
            if error:
                errors["base"] = error
            else:
                return self.async_update_reload_and_abort(entry, data_updates={CONF_TOKEN: user_input[CONF_TOKEN]})
        return self.async_show_form(
            step_id="reauth_confirm",
            data_schema=vol.Schema({vol.Required(CONF_TOKEN): _TOKEN}),
            description_placeholders={"url": entry.data[CONF_URL]},
            errors=errors,
        )
