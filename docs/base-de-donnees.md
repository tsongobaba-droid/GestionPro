# Dictionnaire de la base

<!-- Fichier produit par « npm run docs:base ». Ne pas modifier à la main. -->

107 tables, 211 fonctions, 28 migrations dans `supabase/migrations`, appliquées dans l'ordre de leur nom.

- **Lecture directe** : l'application lit la table, limitée par les règles RLS à l'entreprise et aux droits de la personne.
- **Par fonction** : la table est fermée ; seule une fonction SQL contrôlée y accède.
- Les écritures passent presque toutes par des fonctions. Une colonne suivie de `?` peut rester vide.

## Tables

| Table | Accès | Colonnes |
|---|---|---|
| `advance_regularizations` | Lecture directe | id, company_id, advance_id, purchase_id, amount, status, created_by?, created_at, cancelled_at?, cancelled_by?, cancel_reason? |
| `analytics_settings` | Lecture directe | company_id, max_purchase_price_usd?, max_purchase_price_cdf?, max_cost_per_kg_usd?, max_cost_per_kg_cdf?, min_yield_pct?, yield_drop_points, loss_increase_pct, min_margin_pct, receivable_days, debt_due_days, performance_drop_pct, updated_by?, updated_at |
| `app_errors`<br>Pannes regroupées de l'application. Jamais de nom, de montant, d'adresse ni d'identifiant. | Par fonction | fingerprint, screen, message, app_version?, platform?, occurrences, first_at, last_at |
| `app_releases` | Lecture directe | version, released_on, notes, important, download_url?, published, created_by?, updated_at |
| `audit_logs` | Lecture directe | id, company_id?, table_name, record_id, action, old_data?, new_data?, changed_fields?, actor_id?, device_id?, reason?, created_at |
| `backup_runs` | Par fonction | id, kind, status, started_at, finished_at, size_bytes?, tables?, rows?, sha256?, details? |
| `bank_reconciliations` | Lecture directe | id, company_id, account_id, statement_date, statement_balance, book_balance, gap?, notes?, created_by?, created_at |
| `billing_admin_log` | Par fonction | id, actor_id?, action, target_type, target_id?, company_id?, details, created_at |
| `billing_counters` | Par fonction | kind, year, last |
| `billing_invoices` | Par fonction | id, number, receipt_number, company_id, subscription_id, payment_id?, seller, customer, plan_name, period?, period_start, period_end, list_price, discount, amount, currency?, method_label?, payment_reference?, paid_at, payment_status, status, status_reason?, issued_at |
| `billing_payment_methods` | Par fonction | code, label, kind, instructions?, provider?, needs_reference, active, sort, updated_at |
| `billing_payments` | Par fonction | id, number, company_id, subscription_id, amount, currency, method, reference?, paid_on, proof_path?, payer_note?, status, source, provider?, provider_ref?, declared_by?, validated_by?, validated_at?, reject_reason?, refunded_by?, refunded_at?, refund_reason?, created_at, updated_at |
| `billing_promotions` | Par fonction | id, code, description, kind, value, currency?, starts_at, ends_at?, max_uses?, per_company_uses, plans?, periods?, companies?, first_subscription_only, status, created_by?, created_at, updated_at |
| `billing_settings` | Par fonction | id, trial_days, trial_plan, grace_days, notice_days, seller_name, seller_address?, seller_phone?, seller_email?, seller_tax_id?, invoice_footer?, updated_at, updated_by? |
| `billing_subscriptions` | Par fonction | id, number, company_id, plan_code, plan_name, period?, currency?, list_price, discount, amount_due, promotion_id?, promo_code?, conditions, kind, status, auto_renew, period_start?, period_end?, created_by?, created_at, paid_at?, cancelled_at?, cancel_reason? |
| `buyer_budgets` | Lecture directe | id, company_id, buyer_id, amount, currency, used_amount, remaining_amount?, alert_threshold_pct, allocated_on, allocated_by, reason, status, closed_at?, closed_by?, close_reason?, created_at, updated_at |
| `buyer_funds` | Lecture directe | id, company_id, number, buyer_id, direction, amount, currency, account_id, budget_id?, moved_at, handled_by, reason, reference?, attachment?, status, cancel_reason?, cancelled_by?, cancelled_at?, created_by?, created_at, client_created_at? |
| `buyer_objectives` | Lecture directe | id, company_id, buyer_id, metric, period, target, currency?, valid_from, valid_to?, notes?, status, created_by?, created_at |
| `buyer_reports` | Lecture directe | id, company_id, buyer_id, report_date, zone_id?, kg_declared?, summary, issues?, created_at, client_created_at? |
| `cash_accounts` | Lecture directe | id, company_id, name, kind, currency, status, created_by?, created_at, updated_at, code?, manager_id?, location?, opening_balance, opening_date, bank_name?, holder_name?, account_ref?, operator?, low_balance?, notes? |
| `cash_closings` | Lecture directe | id, company_id, number, account_id, period_start, closing_date, opening_balance, total_in, total_out, theoretical, declared, gap?, justification?, status, closed_by, validated_by?, validated_at?, review_notes?, created_at, client_created_at? |
| `commission_rules` | Lecture directe | id, company_id, name, kind, rate, currency, period, min_kg?, quality?, threshold_pct?, cap?, buyer_id?, zone_id?, valid_from, valid_to?, conditions?, status, created_by?, created_at, updated_at |
| `commissions` | Lecture directe | id, company_id, rule_id, buyer_id, period_start, period_end, base_kg, base_detail, amount, currency, status, payslip_id?, decided_by?, decided_at?, decision_note?, created_at, updated_at |
| `companies`<br>Entreprise cliente (tenant). Un acheteur individuel est une entreprise de type « individuel ». | Lecture directe | id, name, type, default_currency, country, phone?, email?, address?, status, created_by?, created_at, updated_at, deleted_at?, logo_path?, city?, manager_name? |
| `company_counters` | Par fonction | company_id, kind, year, last_value |
| `company_invitations` | Lecture directe | id, company_id, login_email, role_id, job_title?, invited_by?, status, expires_at, responded_at?, created_at |
| `company_security_settings` | Par fonction | company_id, mfa_roles, app_lock_required, app_lock_minutes, offline_max_days, updated_by?, updated_at |
| `company_settings` | Lecture directe | company_id, default_target_moisture, max_price_policy, locale, updated_at, updated_by? |
| `company_subscriptions` | Lecture directe | company_id, plan_code, status, started_at, current_period_end?, updated_at, updated_by?, billing_period?, currency?, price_amount?, subscription_id?, auto_renew, status_reason? |
| `company_users` | Lecture directe | id, company_id, user_id, role_id, status, invited_by?, created_at, updated_at, job_title?, granted_permissions, denied_permissions, status_reason?, status_changed_at?, status_changed_by? |
| `customer_receivables` | Lecture directe | sale_id, company_id, customer_id, initial_amount, paid_amount, credited_amount, balance, currency, due_date?, disputed, dispute_reason?, settled_at?, created_at, updated_at |
| `customers` | Lecture directe | id, company_id, code, name, kind, phone?, address?, country?, city?, email?, contact_person?, currency, payment_terms?, payment_days, credit_limit?, status, status_reason?, notes?, created_by?, created_at, updated_at, client_created_at? |
| `data_requests` | Par fonction | id, number, company_id, type, details, status, answer?, requested_by, handled_by?, created_at, updated_at |
| `deliveries` | Lecture directe | id, company_id, number, sale_id, depot_id, status, departed_at?, expected_at?, delivered_at?, carrier?, vehicle?, driver?, shipped_kg, received_kg?, gap_kg?, gap_reason?, transport_cost, currency?, documents, receiver_name?, receipt_confirmation?, notes?, status_reason?, created_by?, created_at, updated_at, client_created_at? |
| `depots` | Lecture directe | id, company_id, name, zone_id?, location?, description?, status, created_by?, created_at, updated_at, code?, depot_type, manager_id?, manager_phone? |
| `drying_lots` | Lecture directe | id, company_id, number, depot_id?, zone_id?, responsible_id?, status, method, quality?, target_moisture, initial_kg, initial_moisture?, initial_moisture_source?, theoretical_final_kg?, final_kg?, final_moisture?, finished_at?, finished_by?, destination_depot_id?, notes?, final_notes?, status_reason?, created_by?, created_at, updated_at, client_created_at? |
| `drying_operations` | Lecture directe | id, company_id, lot_id, kind, occurred_at, responsible?, weight_kg?, moisture_pct?, loss_kg?, notes?, status, cancel_reason?, created_at |
| `employees` | Lecture directe | id, company_id, number, user_id?, full_name, photo_path?, phone?, address?, category, job_title?, hired_on?, contract_type, salary?, salary_currency?, pay_period, depot_id?, zone_id?, manager_id?, work_currency?, assigned_on?, status, status_reason?, notes?, created_by?, created_at, updated_at |
| `exchange_rates` | Lecture directe | id, company_id, from_currency, to_currency, rate, rate_date, source, created_by?, created_at, cancelled_at?, cancelled_by?, cancel_reason? |
| `finance_categories` | Lecture directe | id, company_id?, kind, code, label, grp, pl_line, managed_by?, status, created_by?, created_at |
| `finance_entries` | Lecture directe | id, company_id, number, kind, category_id, entry_date, due_date?, amount, currency, paid_amount, balance?, depot_id?, counterparty?, origin_type?, origin_id?, responsible_id, attachment?, notes?, status, validated_by?, validated_at?, cancel_reason?, created_by?, created_at, client_created_at?, buyer_id?, zone_id?, over_budget |
| `finance_installments` | Lecture directe | id, company_id, loan_id?, obligation_id?, due_date, principal, interest, created_at |
| `finance_movements` | Lecture directe | id, company_id, account_id, direction, amount, currency, moved_at, source, entry_id?, obligation_id?, loan_id?, transfer_id?, closing_id?, applied_amount, exchange_rate?, rate_date?, principal_part?, interest_part?, fees_part?, reference?, notes?, conflict, status, cancel_reason?, cancelled_at?, cancelled_by?, created_by?, created_at, client_created_at? |
| `finance_obligations` | Lecture directe | id, company_id, number, direction, kind, counterparty, origin?, initial_amount, currency, opened_at, due_date?, settled_amount, balance?, terms?, interest_rate?, status, cancel_reason?, notes?, created_by?, created_at, client_created_at? |
| `finance_settings` | Lecture directe | company_id, approval_usd?, approval_cdf?, large_expense_usd?, large_expense_cdf?, due_soon_days, advance_age_days, updated_by?, updated_at |
| `finance_transfers` | Lecture directe | id, company_id, number, from_account_id, to_account_id, amount, currency, to_amount, to_currency, exchange_rate?, rate_date?, fee, fee_entry_id?, transferred_at, reference?, notes?, status, cancel_reason?, created_by?, created_at, client_created_at? |
| `intelligence_queries` | Lecture directe | id, company_id, user_id, kind, question?, intent?, created_at |
| `inventories` | Lecture directe | id, company_id, number, depot_id, status, counted_at, counted_by?, notes?, decided_at?, decided_by?, decision_reason?, created_at |
| `inventory_lines` | Lecture directe | id, company_id, inventory_id, state, theoretical_kg, counted_kg, gap_kg?, justification? |
| `kpi_targets` | Lecture directe | id, company_id, code, currency?, target?, alert_min?, alert_max?, updated_by?, updated_at |
| `legal_acceptances` | Par fonction | user_id, document, version, accepted_at |
| `loans` | Lecture directe | id, company_id, number, source_kind, lender, principal, currency, received_at, account_id?, interest_rate?, duration_months?, guarantees?, documents?, principal_repaid, interest_paid, fees_paid, balance?, status, cancel_reason?, notes?, created_by?, created_at |
| `lot_costs` | Lecture directe | id, company_id, lot_id, category, amount, currency, incurred_at, description?, created_by?, status, cancel_reason?, created_at, transport_allocation_id? |
| `lot_losses` | Lecture directe | id, company_id, lot_id, kind, cause, quantity_kg, occurred_at, reason, justification?, created_by?, status, cancel_reason?, created_at |
| `lot_purchases` | Lecture directe | id, company_id, lot_id, purchase_id, quantity_kg, status, cancel_reason?, cancelled_at?, cancelled_by?, created_by?, created_at |
| `moisture_measures` | Lecture directe | id, company_id, lot_id, kind, stage, purchase_id?, weight_kg?, moisture_pct, measured_at, measured_by?, notes?, status, cancel_reason?, created_at |
| `notification_deliveries` | Lecture directe | id, company_id, notification_id, user_id, channel, status, attempts, provider?, provider_ref?, error?, next_attempt_at?, sent_at?, confirmed_at?, created_at, updated_at |
| `notification_preferences` | Lecture directe | company_id, user_id, disabled_categories, channels, quiet_start?, quiet_end?, push_min_priority, language, external_consent_at?, phone?, email?, updated_at |
| `notification_scan_runs` | Lecture directe | company_id, last_run_at, created, resolved |
| `notification_settings` | Lecture directe | company_id, drying_max_days, missing_result_days, reminder_hours, escalate_hours, disabled_categories, external_channels, sms_provider?, email_provider?, whatsapp_provider?, updated_by?, updated_at |
| `notifications` | Lecture directe | id, company_id, user_id, code, category, priority, title, body, ref_type?, ref_id?, dedup_key, data, status, group_count, reminder_count, last_sent_at, read_at?, acknowledged_at?, resolved_at?, resolved_by?, auto_resolved, archived_at?, snoozed_until?, escalated, created_at, updated_at |
| `operation_comments` | Lecture directe | id, company_id, ref_type, ref_id, author_id, kind, body, mentions, client_created_at?, created_at |
| `payslips` | Lecture directe | id, company_id, number, employee_id, period_start, period_end, base_salary, bonuses, commissions, deductions, salary_advances, net_amount?, currency, entry_id?, status, notes?, validated_by?, validated_at?, cancel_reason?, created_by?, created_at, updated_at |
| `permissions` | Lecture directe | code, module, description, read_only, sort |
| `plan_price_history` | Par fonction | id, plan_code, period, currency, old_amount?, new_amount?, old_active?, new_active?, changed_by?, changed_at |
| `plan_prices` | Par fonction | id, plan_code, period, currency, amount, active, updated_at, updated_by? |
| `plans` | Lecture directe | code, name, description?, sort, active, is_public, audience, max_users?, max_depots?, max_zones?, max_purchases_month?, features?, excluded_features, conditions?, support_level, updated_at, updated_by? |
| `platform_admins` | Par fonction | user_id, created_at, permissions, full_name? |
| `price_approvals` | Lecture directe | id, company_id, requested_by, zone_id?, rule_id?, currency, requested_price, max_price, quantity_kg?, justification, context, status, decided_by?, decided_at?, decision_reason?, client_created_at?, created_at |
| `price_rules` | Lecture directe | id, company_id, zone_id?, user_id?, role_id?, currency, indicative_price, max_price, valid_from, valid_to?, note?, created_by?, created_at, cancelled_at?, cancelled_by?, cancel_reason? |
| `profiles` | Lecture directe | id, full_name?, phone?, locale, created_at, updated_at, avatar_path? |
| `purchase_payments` | Lecture directe | id, company_id, purchase_id, paid_at, amount, currency, exchange_rate?, rate_date?, amount_applied, method, method_label?, account_id?, paid_by, reference?, notes?, budget_id?, status, created_at, client_created_at?, cancelled_at?, cancelled_by?, cancel_reason? |
| `purchases` | Lecture directe | id, company_id, number, purchased_at, supplier_id, zone_id?, buyer_id, depot_id?, mode, gross_kg, tare_kg, net_kg?, unit, humidity_pct?, quality?, impurities, quality_notes?, unit_price, currency, total_amount, advance_applied, paid_amount, balance?, status, price_level, price_rule_id?, indicative_price?, max_price?, approval_id?, notes?, attachments, created_by?, created_at, updated_at, client_created_at?, cancelled_at?, cancelled_by?, cancel_reason? |
| `push_tokens` | Lecture directe | id, company_id, user_id, device_id?, token, platform?, created_at, last_seen_at, revoked_at? |
| `receivable_reminders` | Lecture directe | id, company_id, sale_id, reminded_at, channel, notes?, created_by? |
| `role_permissions` | Lecture directe | role_id, permission_code |
| `roles` | Lecture directe | id, company_id?, code, name, description?, is_system, created_at, updated_at |
| `sale_lots` | Lecture directe | id, company_id, sale_id, lot_id, quantity_kg |
| `sale_payments` | Lecture directe | id, company_id, sale_id, receipt_number, paid_at, amount, currency, exchange_rate?, rate_date?, amount_applied, method, method_label?, account_id?, received_by, reference?, notes?, status, created_at, client_created_at?, cancelled_at?, cancelled_by?, cancel_reason? |
| `sale_prices` | Lecture directe | id, company_id, kind, price, currency, quality?, state?, max_humidity?, zone_id?, customer_id?, min_kg?, valid_from, valid_to?, notes?, created_by?, created_at, cancelled_at?, cancelled_by?, cancel_reason? |
| `sale_returns` | Lecture directe | id, company_id, number, sale_id, depot_id, quantity_kg, reason, reason_text?, returned_at, condition?, decision, decision_notes?, amount?, credit_number?, decided_by?, decided_at?, status, created_by?, created_at, updated_at, client_created_at? |
| `sales` | Lecture directe | id, company_id, number, sold_at, customer_id, depot_id, seller_id, order_id?, state, quality?, humidity_pct?, quantity_kg, unit_price, currency, gross_amount, discount, extra_fees, transport_cost, net_amount, paid_amount, credited_amount, balance, payment_status, due_date?, reference_price?, reference_kind?, snapshot_cost_per_kg?, snapshot_note?, status, blocked_reason?, notes?, created_by?, validated_at?, validated_by?, cancelled_at?, cancelled_by?, cancel_reason?, created_at, updated_at, client_created_at? |
| `sales_orders` | Lecture directe | id, company_id, number, customer_id, ordered_at, depot_id?, state, quality?, quantity_kg, negotiated_price?, currency, expected_delivery?, payment_terms?, notes?, status, status_reason?, reservation_id?, created_by?, confirmed_at?, confirmed_by?, created_at, updated_at, client_created_at? |
| `security_events` | Par fonction | id, kind, severity, user_id?, company_id?, actor_id?, ip?, details, created_at |
| `security_incident_notes` | Par fonction | id, incident_id, body, author_id?, created_at |
| `security_incidents` | Par fonction | id, number, title, description, severity, status, detected_at, affected?, measures?, root_cause?, people_notified, resolved_at?, created_by?, created_at, updated_at |
| `simulations` | Lecture directe | id, company_id, number, created_by, kind, title?, zone_id?, supplier_id?, quantity_kg?, moisture_pct?, target_moisture?, unit_price?, currency?, costs_total?, sale_price?, yield_pct?, yield_source?, predicted_dry_kg?, predicted_cost_per_kg?, predicted_profit?, risk_level?, inputs, results, decision, purchase_id?, shared, notes?, client_created_at?, created_at, updated_at |
| `staff_settings` | Lecture directe | company_id, buyer_multi_zone, inactivity_days, unjustified_days, unusual_expense_factor, unusual_activity_factor, undelivered_days, quantity_gap_pct, report_every_days?, updated_by?, updated_at |
| `stock_movements` | Lecture directe | id, company_id, depot_id, state, kind, quantity_kg, unit, moved_at, source_key, op_id?, purchase_id?, lot_id?, allocation_id?, transfer_id?, inventory_id?, reservation_id?, reference?, notes?, reason?, attachment?, created_by?, created_at, sale_id?, sale_return_id? |
| `stock_reservations` | Lecture directe | id, company_id, depot_id, state, quantity_kg, customer, reference?, expires_on?, status, notes?, created_by?, created_at, closed_at?, closed_by?, close_reason? |
| `stock_settings` | Lecture directe | company_id, low_stock_kg?, transfer_overdue_hours, weight_gap_percent, old_stock_days, updated_by?, updated_at |
| `stock_transfers` | Lecture directe | id, company_id, number, from_depot_id, to_depot_id, state, quantity_kg, shipped_kg?, received_kg, status, notes?, requested_by?, validated_by?, validated_at?, departed_at?, departed_by?, closed_at?, closed_by?, gap_kg?, gap_reason?, gap_decision?, status_reason?, created_at, updated_at, client_created_at? |
| `supplier_advances` | Lecture directe | id, company_id, number, supplier_id, advance_date, amount, currency, method, method_label?, account_id?, given_by, reason, receipt_ref?, notes?, settled_amount, remaining_amount?, budget_id?, status, created_at, client_created_at?, cancelled_at?, cancelled_by?, cancel_reason? |
| `suppliers` | Lecture directe | id, company_id, code, name, phone?, address?, zone_id?, category, notes?, status, status_reason?, created_by?, created_at, updated_at, client_created_at? |
| `support_access` | Par fonction | id, company_id, requested_by, reason, status, decided_by?, decided_at?, expires_at?, created_at |
| `support_events` | Par fonction | id, ticket_id, actor_id?, kind, old_value?, new_value?, created_at |
| `support_messages` | Par fonction | id, ticket_id, author_id?, side, body, attachment?, created_at |
| `support_settings` | Par fonction | singleton, first_reply_hours, resolution_hours, default_priority, show_targets, auto_close_days?, updated_at, updated_by? |
| `support_tickets` | Par fonction | id, number, company_id, created_by, category, subject, priority, status, assigned_to?, tech?, first_reply_at?, resolved_at?, closed_at?, reopened_count, score?, score_comment?, created_at, updated_at |
| `sync_operations` | Lecture directe | id, company_id, user_id, device_id?, op_type, payload, depends_on, client_created_at, received_at, status, message? |
| `transfer_receipts` | Lecture directe | id, company_id, transfer_id, received_kg, received_at, received_by?, notes?, created_at |
| `transport_cost_allocations` | Lecture directe | id, company_id, transport_id, target_type, target_id?, target_label?, amount, currency, method, notes?, lot_cost_id?, status, cancel_reason?, created_by?, created_at |
| `transports` | Lecture directe | id, company_id, number, kind, status, from_depot_id?, destination_depot_id?, destination?, transfer_id?, vehicle?, carrier?, driver?, departure_at?, expected_at?, arrived_at?, loaded_kg?, departure_kg?, arrival_kg?, cost, extra_costs, currency, responsible_id?, notes?, attachments, status_reason?, created_by?, created_at, updated_at, client_created_at? |
| `user_depots` | Lecture directe | id, company_id, user_id, depot_id, is_primary, permissions?, status, assigned_at, assigned_by?, ended_at?, ended_by?, end_reason? |
| `user_devices` | Lecture directe | id, user_id, company_id, label?, platform?, app_version?, last_seen_at, revoked_at?, revoked_by?, created_at, session_id?, revoke_reason? |
| `user_zones` | Lecture directe | id, company_id, user_id, zone_id, is_primary, supervisor_id?, status, assigned_at, assigned_by?, ended_at?, ended_by?, end_reason?, assignment_kind, planned_end?, notes? |
| `zones` | Lecture directe | id, company_id, name, territory?, description?, status, created_by?, created_at, updated_at, code?, responsible_id?, default_depot_id?, transport_cost_per_kg?, transport_currency? |

## Fichiers

| Dossier | Taille maximale | Visible sans connexion |
|---|---|---|
| `avatars` | 1 Mo | non |
| `company-logos` | 1 Mo | oui |
| `payment-proofs` | 3 Mo | non |
| `purchase-documents` | 3 Mo | non |
| `support-files` | 3 Mo | non |

## Tâches planifiées (heure UTC)

- `cacao-billing-scan` : `3 * * * *`
- `cacao-notifications-scan` : `7 * * * *`

## Fonctions appelées par l'application

- `account_journal(p_account uuid, p_from date, p_to date)`
- `add_purchase_attachment(p_purchase uuid, p_path text)`
- `add_receivable_reminder(p_sale uuid, p_channel text, p_notes text)`
- `admin_app_health()`
- `admin_billing_config()`
- `admin_billing_dashboard(p_filters jsonb)`
- `admin_billing_log(p_limit integer)`
- `admin_customer_history(p_company uuid)`
- `admin_customers(p_filters jsonb)`
- `admin_data_request_update(p_id uuid, p_status text, p_answer text)`
- `admin_incident_save(p_id uuid, p_data jsonb, p_note text)`
- `admin_method_save(p_code text, p_data jsonb)`
- `admin_payment_confirm(p_payment uuid)`
- `admin_payment_refund(p_payment uuid, p_reason text, p_stop boolean)`
- `admin_payment_reject(p_payment uuid, p_reason text)`
- `admin_payments(p_filters jsonb)`
- `admin_plan_save(p_code text, p_data jsonb)`
- `admin_price_save(p_plan text, p_period text, p_currency currency_code, p_amount numeric, p_active boolean)`
- `admin_promotion_save(p_id uuid, p_data jsonb)`
- `admin_release_save(p_data jsonb)`
- `admin_security_overview()`
- `admin_session_close(p_user uuid, p_reason text)`
- `admin_set_company_status(p_company uuid, p_status company_status, p_reason text)`
- `admin_set_subscription(p_company uuid, p_plan text, p_status subscription_status, p_period_end timestamp with time zone)`
- `admin_settings_save(p_data jsonb)`
- `admin_subscription_action(p_company uuid, p_action text, p_reason text, p_data jsonb)`
- `admin_support_config()`
- `admin_support_dashboard(p_from date, p_to date)`
- `admin_support_diagnostics(p_company uuid)`
- `admin_support_list(p_filters jsonb)`
- `admin_support_reply(p_ticket uuid, p_id uuid, p_body text, p_internal boolean, p_status text)`
- `admin_support_request(p_company uuid, p_reason text)`
- `admin_support_settings_save(p_data jsonb)`
- `admin_support_update(p_ticket uuid, p_data jsonb)`
- `allocatable_purchases(p_company uuid, p_zone uuid, p_depot uuid)`
- `allocate_budget(p_company uuid, p_buyer uuid, p_amount numeric, p_currency currency_code, p_reason text, p_threshold numeric, p_allocated_on date)`
- `analytics_alerts(p_company uuid)`
- `analytics_compare(p_company uuid, p_from1 date, p_to1 date, p_from2 date, p_to2 date, p_filters jsonb)`
- `analytics_dashboard(p_company uuid, p_from date, p_to date, p_filters jsonb)`
- `analytics_kpis(p_company uuid, p_from date, p_to date, p_filters jsonb)`
- `analytics_report(p_company uuid, p_kind text, p_from date, p_to date, p_filters jsonb)`
- `analytics_section(p_company uuid, p_section text, p_from date, p_to date, p_filters jsonb)`
- `app_error_report(p_screen text, p_message text, p_version text, p_platform text)`
- `archive_objective(p_id uuid)`
- `assign_buyer_zone(p_company uuid, p_user uuid, p_zone uuid, p_primary boolean, p_supervisor uuid, p_kind text, p_planned_end date, p_notes text)`
- `assign_depot(p_company uuid, p_user uuid, p_depot uuid, p_primary boolean, p_permissions text[])`
- `assign_zone(p_company uuid, p_user uuid, p_zone uuid, p_primary boolean, p_supervisor uuid)`
- `billing_cancel_order(p_company uuid, p_order uuid)`
- `billing_declare_payment(p_company uuid, p_order uuid, p_method text, p_reference text, p_paid_on date, p_proof_path text, p_note text)`
- `billing_overview(p_company uuid)`
- `billing_promo_preview(p_company uuid, p_plan text, p_period text, p_currency currency_code, p_code text)`
- `billing_set_auto_renew(p_company uuid, p_on boolean)`
- `billing_subscribe(p_company uuid, p_plan text, p_period text, p_currency currency_code, p_promo text, p_auto_renew boolean)`
- `buyer_budget_summary(p_company uuid)`
- `buyer_performance(p_company uuid, p_from date, p_to date, p_filters jsonb)`
- `buyer_situation(p_company uuid, p_buyer uuid)`
- `buyer_summary(p_company uuid, p_buyer uuid)`
- `calculate_commissions(p_company uuid, p_from date, p_to date)`
- `cancel_advance(p_advance uuid, p_reason text)`
- `cancel_buyer_funds(p_id uuid, p_reason text)`
- `cancel_drying_entry(p_kind text, p_id uuid, p_reason text)`
- `cancel_exchange_rate(p_rate uuid, p_reason text)`
- `cancel_finance_entry(p_entry uuid, p_reason text)`
- `cancel_finance_movement(p_movement uuid, p_reason text)`
- `cancel_finance_obligation(p_obligation uuid, p_reason text)`
- `cancel_finance_transfer(p_transfer uuid, p_reason text)`
- `cancel_invitation(p_invitation uuid)`
- `cancel_loan(p_loan uuid, p_reason text)`
- `cancel_lot_allocation(p_allocation uuid, p_reason text)`
- `cancel_payment(p_payment uuid, p_reason text)`
- `cancel_payslip(p_id uuid, p_reason text)`
- `cancel_price_rule(p_rule uuid, p_reason text)`
- `cancel_purchase(p_purchase uuid, p_reason text)`
- `cancel_regularization(p_regularization uuid, p_reason text)`
- `cancel_sale(p_sale uuid, p_reason text)`
- `cancel_sale_payment(p_payment uuid, p_reason text)`
- `cancel_sale_price(p_price uuid, p_reason text)`
- `cancel_transport_allocation(p_allocation uuid, p_reason text)`
- `change_lot_status(p_lot uuid, p_status lot_status, p_reason text)`
- `change_transfer_status(p_transfer uuid, p_status transfer_status, p_reason text)`
- `check_purchase_price(p_company uuid, p_currency currency_code, p_price numeric, p_zone uuid, p_date date)`
- `close_budget(p_budget uuid, p_status budget_status, p_reason text)`
- `comment_create(p_company uuid, p_payload jsonb)`
- `company_devices(p_company uuid)`
- `company_export_start(p_company uuid)`
- `company_export_table(p_company uuid, p_table text, p_offset integer)`
- `company_members(p_company uuid)`
- `company_security(p_company uuid)`
- `company_security_save(p_company uuid, p_data jsonb)`
- `correct_purchase(p_purchase uuid, p_gross numeric, p_tare numeric, p_unit_price numeric, p_humidity numeric, p_quality cocoa_quality, p_impurities boolean, p_quality_notes text, p_notes text, p_reason text)`
- `create_company(p_name text, p_type company_type, p_default_currency currency_code, p_phone text, p_city text, p_country text, p_manager_name text, p_email text, p_address text)`
- `create_loan(p_company uuid, p_data jsonb)`
- `create_payslip(p_company uuid, p_data jsonb)`
- `create_price_rule(p_company uuid, p_currency currency_code, p_indicative numeric, p_max numeric, p_zone uuid, p_user uuid, p_role uuid, p_valid_from date, p_valid_to date, p_note text)`
- `customer_statement(p_customer uuid)`
- `data_quality_checks(p_company uuid)`
- `data_request_cancel(p_company uuid, p_id uuid)`
- `data_request_create(p_company uuid, p_type text, p_details text, p_confirm_name text)`
- `decide_inventory(p_inventory uuid, p_approve boolean, p_reason text)`
- `decide_price_approval(p_approval uuid, p_approve boolean, p_reason text)`
- `decide_return(p_return uuid, p_decision return_decision, p_notes text, p_amount numeric)`
- `delete_role(p_role uuid)`
- `depot_stock_origin(p_depot uuid)`
- `device_register(p_company uuid, p_device uuid, p_platform text, p_version text, p_label text)`
- `device_restore(p_company uuid, p_device uuid)`
- `device_revoke(p_company uuid, p_device uuid, p_reason text)`
- `drying_history(p_company uuid, p_from date, p_to date, p_zone uuid, p_method drying_method)`
- `end_depot_assignment(p_assignment uuid, p_reason text)`
- `end_zone_assignment(p_assignment uuid, p_reason text)`
- `finance_accounts(p_company uuid)`
- `finance_alerts(p_company uuid)`
- `finance_dashboard(p_company uuid, p_from date, p_to date, p_filters jsonb)`
- `finance_report(p_company uuid, p_kind text, p_from date, p_to date, p_filters jsonb)`
- `home_summary(p_company uuid)`
- `income_statement(p_company uuid, p_from date, p_to date, p_filters jsonb)`
- `intelligence_assistant(p_company uuid, p_question text, p_currency currency_code)`
- `intelligence_capacity(p_company uuid, p_currency currency_code, p_safety numeric)`
- `intelligence_context(p_company uuid, p_filters jsonb)`
- `intelligence_report(p_company uuid, p_kind text, p_from date, p_to date, p_currency currency_code)`
- `intelligence_suppliers(p_company uuid, p_from date, p_to date, p_currency currency_code)`
- `intelligence_yield(p_company uuid, p_filters jsonb)`
- `intelligence_zones(p_company uuid, p_from date, p_to date, p_currency currency_code)`
- `invite_member(p_company uuid, p_login_email text, p_role uuid, p_job_title text)`
- `legal_accept(p_document text, p_version text)`
- `legal_status()`
- `login_failed(p_login text)`
- `lot_allocations_pull(p_company uuid, p_since timestamp with time zone)`
- `lot_cost_summary(p_lot uuid)`
- `lot_traceability(p_lot uuid)`
- `member_activity(p_company uuid, p_user uuid, p_limit integer)`
- `member_mfa_reset(p_company uuid, p_user uuid, p_reason text)`
- `mfa_changed()`
- `my_companies()`
- `my_invitations()`
- `notification_deliveries_list(p_company uuid, p_all boolean)`
- `notification_preferences_get(p_company uuid)`
- `notification_preferences_save(p_company uuid, p_data jsonb)`
- `notification_settings_get(p_company uuid)`
- `notification_settings_save(p_company uuid, p_data jsonb)`
- `notification_update(p_company uuid, p_payload jsonb)`
- `notifications_list(p_company uuid, p_limit integer)`
- `notifications_scan(p_company uuid, p_force boolean)`
- `operation_comments_list(p_company uuid, p_ref_type text, p_ref_id uuid)`
- `platform_me()`
- `profile_save(p_full_name text, p_phone text, p_locale text, p_avatar text)`
- `purchase_dashboard(p_company uuid, p_from date, p_to date, p_zone uuid, p_supplier uuid, p_buyer uuid, p_depot uuid, p_currency currency_code, p_payment_status text)`
- `purchases_awaiting_entry(p_company uuid)`
- `push_token_register(p_company uuid, p_token text, p_platform text, p_device text)`
- `push_token_revoke(p_company uuid, p_token text)`
- `record_login(p_company uuid, p_device text)`
- `record_logout(p_company uuid, p_device text)`
- `release_reservation(p_reservation uuid, p_reason text)`
- `respond_invitation(p_invitation uuid, p_accept boolean)`
- `sale_margin(p_sale uuid)`
- `sale_traceability(p_sale uuid)`
- `sales_dashboard(p_company uuid, p_from date, p_to date, p_filters jsonb)`
- `sales_report(p_company uuid, p_from date, p_to date, p_group text, p_filters jsonb)`
- `save_analytics_settings(p_company uuid, p_data jsonb)`
- `save_bank_reconciliation(p_account uuid, p_date date, p_statement_balance numeric, p_notes text)`
- `save_cash_account(p_company uuid, p_account uuid, p_name text, p_kind cash_account_kind, p_currency currency_code, p_status record_status)`
- `save_commission_rule(p_company uuid, p_rule uuid, p_data jsonb)`
- `save_employee(p_company uuid, p_employee uuid, p_data jsonb)`
- `save_finance_account(p_company uuid, p_account uuid, p_data jsonb)`
- `save_finance_category(p_company uuid, p_data jsonb)`
- `save_finance_settings(p_company uuid, p_data jsonb)`
- `save_kpi_target(p_company uuid, p_code text, p_currency currency_code, p_target numeric, p_alert_min numeric, p_alert_max numeric)`
- `save_objective(p_company uuid, p_data jsonb)`
- `save_role(p_company uuid, p_role uuid, p_name text, p_description text, p_permissions text[])`
- `save_sale_price(p_company uuid, p_data jsonb)`
- `save_staff_settings(p_company uuid, p_data jsonb)`
- `save_stock_settings(p_company uuid, p_low_stock_kg numeric, p_transfer_overdue_hours integer, p_weight_gap_percent numeric, p_old_stock_days integer)`
- `sessions_close(p_company uuid, p_user uuid)`
- `set_customer_status(p_customer uuid, p_active boolean, p_reason text)`
- `set_employee_status(p_employee uuid, p_status text, p_reason text)`
- `set_member_permissions(p_company uuid, p_user uuid, p_granted text[], p_denied text[])`
- `set_member_role(p_company uuid, p_user uuid, p_role uuid)`
- `set_member_status(p_company uuid, p_user uuid, p_status member_status, p_reason text)`
- `set_receivable_dispute(p_sale uuid, p_disputed boolean, p_reason text)`
- `set_supplier_status(p_supplier uuid, p_status record_status, p_reason text)`
- `simulation_accuracy(p_company uuid)`
- `staff_alerts(p_company uuid)`
- `staff_dashboard(p_company uuid, p_from date, p_to date, p_filters jsonb)`
- `staff_report(p_company uuid, p_kind text, p_from date, p_to date, p_filters jsonb)`
- `stock_overview(p_company uuid)`
- `supplier_summary(p_supplier uuid)`
- `support_access_decide(p_company uuid, p_id uuid, p_approve boolean, p_hours integer)`
- `support_my_tickets(p_company uuid)`
- `support_ticket_confirm(p_ticket uuid, p_solved boolean, p_score integer, p_comment text)`
- `support_ticket_create(p_company uuid, p_data jsonb)`
- `support_ticket_get(p_id uuid)`
- `support_ticket_reply(p_ticket uuid, p_id uuid, p_body text, p_attachment text)`
- `sync_push(p_ops jsonb, p_device_id text)`
- `update_company(p_company uuid, p_name text, p_phone text, p_email text, p_address text, p_city text, p_country text, p_manager_name text, p_default_currency currency_code)`
- `update_customer(p_customer uuid, p_data jsonb)`
- `update_depot_details(p_depot uuid, p_code text, p_type depot_type, p_manager uuid, p_manager_phone text, p_location text)`
- `update_lot(p_lot uuid, p_depot uuid, p_zone uuid, p_responsible uuid, p_method drying_method, p_quality cocoa_quality, p_target numeric, p_notes text, p_reason text)`
- `update_member(p_company uuid, p_user uuid, p_full_name text, p_phone text, p_job_title text)`
- `update_sale_draft(p_sale uuid, p_data jsonb)`
- `update_supplier(p_supplier uuid, p_name text, p_phone text, p_address text, p_zone uuid, p_category supplier_category, p_notes text)`
- `validate_cash_closing(p_closing uuid, p_approve boolean, p_notes text)`
- `validate_commission(p_id uuid, p_approve boolean, p_note text)`
- `validate_finance_entry(p_entry uuid, p_approve boolean, p_reason text)`
- `validate_payslip(p_id uuid)`

## Fonctions réservées au serveur

- `billing_provider_event(p_provider text, p_provider_ref text, p_order uuid, p_method text, p_amount numeric, p_currency currency_code, p_success boolean, p_error text)`
- `notification_dispatch_claim(p_limit integer)`
- `notification_dispatch_report(p_id uuid, p_status text, p_provider_ref text, p_error text)`
- `svc_add_member(p_actor uuid, p_company uuid, p_user uuid, p_role uuid, p_job_title text, p_full_name text, p_phone text)`
- `svc_assert_can_reset(p_actor uuid, p_company uuid, p_user uuid)`
- `svc_can_create_member(p_actor uuid, p_company uuid, p_role uuid)`
- `svc_purge_test_company(p_company uuid)`
- `svc_record_reset(p_actor uuid, p_company uuid, p_user uuid)`
