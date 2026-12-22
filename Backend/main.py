"""Compatibility entry point for running ``uvicorn main:app`` from Backend."""

from app.main import app

__all__ = ["app"]
