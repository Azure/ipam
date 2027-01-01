import { useCallback, useEffect, useState } from "react";
import { useLocation, useNavigate } from "react-router";

/**
 * Hands a range over to the Reservations page, so that Back returns to the choices made on this one.
 *
 * The choices are kept in this page's history entry, and dropped once Back has used them. Any other way of
 * reaching the page starts afresh.
 *
 * @returns {{kept: Object|null, reserve: function(Object, string, Object): void}} - The choices to start from,
 *   and a function taking the Block, the CIDR to reserve in it and the choices to keep. The browser stores the
 *   choices, so they should only identify things rather than hold their data.
 */
export default function useReserve() {
  const navigate = useNavigate();
  const { pathname, state } = useLocation();

  const [kept] = useState(state);

  useEffect(() => {
    if (kept) {
      navigate(pathname, { replace: true });
    }
  }, [kept, navigate, pathname]);

  const reserve = useCallback((block, cidr, choices) => {
    navigate(pathname, { replace: true, state: choices });

    navigate("/configure/reservations", {
      state: {
        space: { name: block.parentSpace },
        block: { id: block.id, name: block.name, parentSpace: block.parentSpace, cidr: block.cidr },
        cidr
      }
    });
  }, [navigate, pathname]);

  return { kept, reserve };
}
