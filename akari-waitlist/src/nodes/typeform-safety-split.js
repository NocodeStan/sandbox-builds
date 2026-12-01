// One item per missed sign-up, each sent to the intake as a Typeform delivery.
return $('Plan Typeform Check').first().json.payloads.map((p) => ({ json: p }));
