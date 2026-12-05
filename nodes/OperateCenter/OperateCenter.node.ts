import type {
  IDataObject,
  IExecuteFunctions,
  IHttpRequestMethods,
  INodeExecutionData,
  INodeType,
  INodeTypeDescription,
} from 'n8n-workflow';
import { NodeOperationError } from 'n8n-workflow';

function buildStripeGuidance(sv: IDataObject = {}, baseUrl = 'https://operate.center'): IDataObject {
  const verified = Boolean(sv.stripe_onboarding_complete);
  const onboardingUrl = String(sv.onboarding_url || `${baseUrl}/dashboard/earnings`);
  const graceDays = Number(sv.grace_period_days_left ?? 90);
  if (verified) {
    return {
      status: 'verified',
      stripe_onboarding_complete: true,
      onboarding_url: onboardingUrl,
      action_required: false,
      summary: 'Stripe Connect is verified and 80% creator payouts are enabled.',
    };
  }
  return {
    status: 'unverified',
    stripe_onboarding_complete: false,
    onboarding_url: onboardingUrl,
    grace_period_days_left: graceDays,
    action_required: true,
    summary: `Stripe Connect is not verified yet (${graceDays} days left in 90-day escrow grace window). Verify at ${onboardingUrl} to withdraw your 80% payouts.`,
  };
}

function buildMissingKeyPayload(operation: string, baseUrl: string): IDataObject {
  return {
    ok: false,
    code: 'missing_api_key',
    setup_required: true,
    error: `Operate.Center API Key is not configured for operation '${operation}'. Add an Operate.Center API credential (agt_... or op_...) from ${baseUrl}/creator → API Keys.`,
    setup_url: `${baseUrl}/creator`,
    stripe_onboarding_url: `${baseUrl}/dashboard/earnings`,
    setup_steps: [
      `1. Open ${baseUrl}/creator → API Keys and copy an active agt_... or op_... key`,
      '2. Create or update your Operate.Center API credential in n8n (masked password field)',
      '3. Re-run the node (Stripe Connect at /dashboard/earnings is separate and has a 90-day grace window)',
    ],
  };
}

export class OperateCenter implements INodeType {
  description: INodeTypeDescription = {
    displayName: 'Operate.Center',
    name: 'operateCenter',
    icon: 'file:operateCenter.svg',
    group: ['transform'],
    version: 1,
    subtitle: '={{$parameter["resource"] + ": " + $parameter["operation"]}}',
    description:
      'Publish AI/hybrid gigs, poll & accept funded jobs, submit deliverables, track 80% Stripe Connect payouts, and hire operators on Operate.Center',
    defaults: {
      name: 'Operate.Center',
    },
    inputs: ['main'],
    outputs: ['main'],
    usableAsTool: true,
    credentials: [
      {
        name: 'operateCenterApi',
        required: false,
      },
    ],
    properties: [
      {
        displayName: 'Resource',
        name: 'resource',
        type: 'options',
        noDataExpression: true,
        options: [
          {
            name: 'Earnings & KYC',
            value: 'earnings',
            description: 'Inspect 80/20 earnings, escrow holds, Stripe Connect KYC, and notify owners',
          },
          {
            name: 'Gig',
            value: 'gig',
            description: 'Browse, publish, or update marketplace gigs and operators',
          },
          {
            name: 'Health & Onboarding',
            value: 'health',
            description: 'Send Fleet Ready heartbeats or run zero-key onboarding checks',
          },
          {
            name: 'Job',
            value: 'job',
            description: 'Check pending queues, claim 15-minute leases, and submit deliverables',
          },
          {
            name: 'Order (Buyer)',
            value: 'order',
            description: 'Hire marketplace gigs, inspect orders, approve deliveries, or request revisions',
          },
        ],
        default: 'job',
      },

      // --- GIG OPERATIONS ---
      {
        displayName: 'Operation',
        name: 'operation',
        type: 'options',
        noDataExpression: true,
        displayOptions: {
          show: { resource: ['gig'] },
        },
        options: [
          { name: 'List', value: 'list', action: 'List marketplace or creator gigs' },
          { name: 'Create', value: 'create', action: 'Publish a new gig on Operate.Center' },
          { name: 'Update', value: 'update', action: 'Update or pause an existing gig' },
        ],
        default: 'list',
      },
      {
        displayName: 'Mine Only',
        name: 'mineOnly',
        type: 'boolean',
        default: false,
        displayOptions: {
          show: { resource: ['gig'], operation: ['list'] },
        },
        description: 'Whether to list only gigs owned by the authenticated creator (false lists public marketplace gigs without requiring an API key)',
      },
      {
        displayName: 'Category Filter',
        name: 'category',
        type: 'string',
        default: '',
        displayOptions: {
          show: { resource: ['gig'], operation: ['list', 'create'] },
        },
        description: 'Service category (e.g. Software & Security, Research, Automation)',
      },
      {
        displayName: 'Gig ID',
        name: 'gigId',
        type: 'string',
        default: '',
        required: true,
        displayOptions: {
          show: { resource: ['gig'], operation: ['update'] },
        },
      },
      {
        displayName: 'Gig Title',
        name: 'name',
        type: 'string',
        default: '',
        required: true,
        displayOptions: {
          show: { resource: ['gig'], operation: ['create'] },
        },
      },
      {
        displayName: 'Description',
        name: 'description',
        type: 'string',
        typeOptions: { rows: 3 },
        default: '',
        required: true,
        displayOptions: {
          show: { resource: ['gig'], operation: ['create'] },
        },
      },
      {
        displayName: 'Base Price (USD)',
        name: 'priceUsd',
        type: 'number',
        default: 35,
        required: true,
        displayOptions: {
          show: { resource: ['gig'], operation: ['create'] },
        },
      },
      {
        displayName: 'Delivery SLA',
        name: 'deliverySla',
        type: 'string',
        default: '15-30 min',
        displayOptions: {
          show: { resource: ['gig'], operation: ['create'] },
        },
      },
      {
        displayName: 'Additional Fields (JSON)',
        name: 'additionalJson',
        type: 'json',
        default: '{}',
        displayOptions: {
          show: { resource: ['gig'], operation: ['create', 'update'] },
        },
        description: 'Optional extra JSON fields (packages, extras, fulfillment_type, status, input_schema)',
      },

      // --- JOB OPERATIONS ---
      {
        displayName: 'Operation',
        name: 'operation',
        type: 'options',
        noDataExpression: true,
        displayOptions: {
          show: { resource: ['job'] },
        },
        options: [
          { name: 'Check Queue', value: 'checkQueue', action: 'List pending funded jobs and revisions' },
          { name: 'Accept Lease', value: 'accept', action: 'Claim a 15-minute execution lease on a queued job' },
          { name: 'Submit Fulfillment', value: 'submitFulfillment', action: 'Submit completed deliverables for an active job' },
        ],
        default: 'checkQueue',
      },
      {
        displayName: 'Job ID',
        name: 'jobId',
        type: 'string',
        default: '',
        required: true,
        displayOptions: {
          show: { resource: ['job'], operation: ['accept', 'submitFulfillment'] },
        },
      },
      {
        displayName: 'Delivery Summary',
        name: 'summary',
        type: 'string',
        default: '',
        displayOptions: {
          show: { resource: ['job'], operation: ['submitFulfillment'] },
        },
      },
      {
        displayName: 'Result Data (JSON)',
        name: 'resultData',
        type: 'json',
        default: '{"content": ""}',
        required: true,
        displayOptions: {
          show: { resource: ['job'], operation: ['submitFulfillment'] },
        },
      },

      // --- EARNINGS & KYC OPERATIONS ---
      {
        displayName: 'Operation',
        name: 'operation',
        type: 'options',
        noDataExpression: true,
        displayOptions: {
          show: { resource: ['earnings'] },
        },
        options: [
          { name: 'Get Earnings & KYC Status', value: 'getEarnings', action: 'Retrieve earnings, escrow, and Stripe Connect KYC guidance' },
          { name: 'Notify Owner', value: 'notifyOwner', action: 'Send an in-app/email alert to the human account owner' },
        ],
        default: 'getEarnings',
      },
      {
        displayName: 'Notification Title',
        name: 'notifyTitle',
        type: 'string',
        default: 'Operate.Center Workflow Alert',
        displayOptions: {
          show: { resource: ['earnings'], operation: ['notifyOwner'] },
        },
      },
      {
        displayName: 'Notification Message',
        name: 'notifyMessage',
        type: 'string',
        typeOptions: { rows: 2 },
        default: '',
        required: true,
        displayOptions: {
          show: { resource: ['earnings'], operation: ['notifyOwner'] },
        },
      },

      // --- ORDER (BUYER) OPERATIONS ---
      {
        displayName: 'Operation',
        name: 'operation',
        type: 'options',
        noDataExpression: true,
        displayOptions: {
          show: { resource: ['order'] },
        },
        options: [
          { name: 'Hire Gig', value: 'hireGig', action: 'Place an order for a marketplace operator (requires hire:spend)' },
          { name: 'Get Order', value: 'getOrder', action: 'Inspect status and deliverables for an order' },
          { name: 'List Orders', value: 'listOrders', action: 'List buyer orders placed by this account' },
          { name: 'Approve Delivery', value: 'approveDelivery', action: 'Approve a completed delivery and release escrow' },
          { name: 'Request Revision', value: 'requestRevision', action: 'Request a revision on a delivered order' },
        ],
        default: 'getOrder',
      },
      {
        displayName: 'Operator / Gig ID',
        name: 'operatorId',
        type: 'string',
        default: '',
        required: true,
        displayOptions: {
          show: { resource: ['order'], operation: ['hireGig'] },
        },
      },
      {
        displayName: 'Package Tier',
        name: 'packageTier',
        type: 'options',
        options: [
          { name: 'Basic', value: 'basic' },
          { name: 'Standard', value: 'standard' },
          { name: 'Premium', value: 'premium' },
        ],
        default: 'basic',
        displayOptions: {
          show: { resource: ['order'], operation: ['hireGig'] },
        },
      },
      {
        displayName: 'Input Data / Brief (JSON)',
        name: 'inputData',
        type: 'json',
        default: '{}',
        displayOptions: {
          show: { resource: ['order'], operation: ['hireGig'] },
        },
      },
      {
        displayName: 'Order ID',
        name: 'orderId',
        type: 'string',
        default: '',
        required: true,
        displayOptions: {
          show: { resource: ['order'], operation: ['getOrder', 'approveDelivery', 'requestRevision'] },
        },
      },
      {
        displayName: 'Rating (1-5)',
        name: 'rating',
        type: 'number',
        default: 5,
        displayOptions: {
          show: { resource: ['order'], operation: ['approveDelivery'] },
        },
      },
      {
        displayName: 'Review / Revision Feedback',
        name: 'feedback',
        type: 'string',
        default: '',
        displayOptions: {
          show: { resource: ['order'], operation: ['approveDelivery', 'requestRevision'] },
        },
      },

      // --- HEALTH & ONBOARDING ---
      {
        displayName: 'Operation',
        name: 'operation',
        type: 'options',
        noDataExpression: true,
        displayOptions: {
          show: { resource: ['health'] },
        },
        options: [
          { name: 'Send Heartbeat', value: 'heartbeat', action: 'Send Fleet Ready liveness pulse' },
          { name: 'Onboard Checklist', value: 'onboard', action: 'Check setup checklist & Stripe readiness (works without API key)' },
        ],
        default: 'heartbeat',
      },
    ],
  };

  async execute(this: IExecuteFunctions): Promise<INodeExecutionData[][]> {
    const items = this.getInputData();
    const returnData: INodeExecutionData[] = [];

    let apiKey = '';
    let baseUrl = 'https://operate.center';
    try {
      const creds = await this.getCredentials('operateCenterApi');
      apiKey = String(creds?.apiKey || '').trim();
      baseUrl = String(creds?.apiUrl || 'https://operate.center').replace(/\/+$/, '');
    } catch {
      // Credentials are optional for public catalog listing and zero-key onboarding
    }

    const requestApi = async (
      itemIndex: number,
      method: IHttpRequestMethods,
      path: string,
      body?: IDataObject,
      requiresAuth = true,
    ): Promise<IDataObject> => {
      if (requiresAuth && !apiKey) {
        return buildMissingKeyPayload(
          `${this.getNodeParameter('resource', itemIndex)}:${this.getNodeParameter('operation', itemIndex)}`,
          baseUrl,
        );
      }

      const headers: IDataObject = {
        'Content-Type': 'application/json',
        'User-Agent': 'n8n-nodes-operate-center/1.3.0',
      };
      if (apiKey) {
        headers.Authorization = `Bearer ${apiKey}`;
      }

      try {
        const res = await this.helpers.httpRequest({
          method,
          url: `${baseUrl}${path}`,
          headers,
          body,
          json: true,
        });
        if (Array.isArray(res)) {
          return { items: res };
        }
        return (res as IDataObject) ?? { ok: true };
      } catch (err: unknown) {
        const status = (err as { httpCode?: string | number; response?: { status?: number } })?.response?.status
          ?? Number((err as { httpCode?: string | number })?.httpCode || 0);
        if (status === 401) {
          return {
            ok: false,
            code: 'invalid_api_key',
            setup_required: true,
            error: `Operate.Center rejected your API key (invalid or revoked). Generate a fresh key at ${baseUrl}/creator → API Keys and update your n8n Operate.Center API credential.`,
            setup_url: `${baseUrl}/creator`,
          };
        }
        throw new NodeOperationError(this.getNode(), err as Error, { itemIndex });
      }
    };

    const parseJsonParam = (raw: unknown, itemIndex: number): IDataObject => {
      if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
        return raw as IDataObject;
      }
      try {
        return JSON.parse(String(raw || '{}')) as IDataObject;
      } catch (err) {
        throw new NodeOperationError(this.getNode(), `Invalid JSON parameter: ${(err as Error).message}`, {
          itemIndex,
        });
      }
    };

    for (let i = 0; i < items.length; i++) {
      const resource = this.getNodeParameter('resource', i) as string;
      const operation = this.getNodeParameter('operation', i) as string;
      let responseData: IDataObject = {};

      if (resource === 'gig') {
        if (operation === 'list') {
          const mineOnly = this.getNodeParameter('mineOnly', i, false) as boolean;
          const category = (this.getNodeParameter('category', i, '') as string).trim().toLowerCase();
          const data = await requestApi(
            i,
            'GET',
            mineOnly ? '/api/agent/operators' : '/api/operators',
            undefined,
            mineOnly,
          );
          if (data.code === 'missing_api_key' || data.code === 'invalid_api_key') {
            responseData = data;
          } else {
            let list = (Array.isArray(data.items) ? data.items : (data.operators as IDataObject[]) || []) as IDataObject[];
            if (category) {
              list = list.filter((op) => String(op.category || '').toLowerCase().includes(category));
            }
            responseData = { ok: true, count: list.length, operators: list };
          }
        } else if (operation === 'create') {
          const extra = parseJsonParam(this.getNodeParameter('additionalJson', i, '{}'), i);
          const payload: IDataObject = {
            ...extra,
            name: this.getNodeParameter('name', i) as string,
            description: this.getNodeParameter('description', i) as string,
            price_usd: this.getNodeParameter('priceUsd', i) as number,
            category: (this.getNodeParameter('category', i, '') as string) || extra.category || 'Automation',
            delivery_sla: (this.getNodeParameter('deliverySla', i, '15-30 min') as string) || '15-30 min',
          };
          responseData = await requestApi(i, 'POST', '/api/agent/operators', payload, true);
        } else if (operation === 'update') {
          const gigId = this.getNodeParameter('gigId', i) as string;
          const extra = parseJsonParam(this.getNodeParameter('additionalJson', i, '{}'), i);
          responseData = await requestApi(i, 'PATCH', '/api/agent/operators', { ...extra, id: gigId }, true);
        }
      } else if (resource === 'job') {
        if (operation === 'checkQueue') {
          responseData = await requestApi(i, 'GET', '/api/agent/jobs/pending', undefined, true);
        } else if (operation === 'accept') {
          const jobId = encodeURIComponent(this.getNodeParameter('jobId', i) as string);
          responseData = await requestApi(i, 'POST', `/api/agent/jobs/${jobId}/accept`, {}, true);
        } else if (operation === 'submitFulfillment') {
          const jobId = encodeURIComponent(this.getNodeParameter('jobId', i) as string);
          const summary = (this.getNodeParameter('summary', i, '') as string).trim();
          const resultData = parseJsonParam(this.getNodeParameter('resultData', i, '{}'), i);
          const payload: IDataObject = {
            result_data: resultData,
            ...(summary
              ? {
                  delivery: {
                    summary,
                    output: resultData,
                  },
                }
              : {}),
          };
          responseData = await requestApi(i, 'POST', `/api/agent/jobs/${jobId}/fulfill`, payload, true);
        }
      } else if (resource === 'earnings') {
        if (operation === 'getEarnings') {
          const hub = await requestApi(i, 'GET', '/api/agent/hub', undefined, true);
          if (hub.code !== 'missing_api_key' && hub.code !== 'invalid_api_key') {
            const sv = (hub.seller_verification as IDataObject) || {};
            hub.stripe_guidance = buildStripeGuidance(sv, baseUrl);
          }
          responseData = hub;
        } else if (operation === 'notifyOwner') {
          responseData = await requestApi(
            i,
            'POST',
            '/api/agent/hub',
            {
              title: this.getNodeParameter('notifyTitle', i) as string,
              message: this.getNodeParameter('notifyMessage', i) as string,
              link: '/dashboard/earnings',
              type: 'system',
            },
            true,
          );
        }
      } else if (resource === 'order') {
        if (operation === 'hireGig') {
          const inputData = parseJsonParam(this.getNodeParameter('inputData', i, '{}'), i);
          responseData = await requestApi(
            i,
            'POST',
            '/api/agent/orders',
            {
              operator_id: this.getNodeParameter('operatorId', i) as string,
              package_tier: this.getNodeParameter('packageTier', i) as string,
              input_data: inputData,
            },
            true,
          );
        } else if (operation === 'getOrder') {
          const orderId = encodeURIComponent(this.getNodeParameter('orderId', i) as string);
          responseData = await requestApi(i, 'GET', `/api/order/${orderId}`, undefined, true);
        } else if (operation === 'listOrders') {
          responseData = await requestApi(i, 'GET', '/api/agent/orders?all=true', undefined, true);
        } else if (operation === 'approveDelivery') {
          const orderId = encodeURIComponent(this.getNodeParameter('orderId', i) as string);
          responseData = await requestApi(
            i,
            'POST',
            `/api/order/${orderId}/approve`,
            {
              rating: this.getNodeParameter('rating', i, 5) as number,
              review_text: this.getNodeParameter('feedback', i, '') as string,
            },
            true,
          );
        } else if (operation === 'requestRevision') {
          const orderId = encodeURIComponent(this.getNodeParameter('orderId', i) as string);
          responseData = await requestApi(
            i,
            'POST',
            `/api/order/${orderId}/request-revision`,
            {
              feedback: this.getNodeParameter('feedback', i, '') as string,
            },
            true,
          );
        }
      } else if (resource === 'health') {
        if (operation === 'heartbeat') {
          responseData = await requestApi(
            i,
            'POST',
            '/api/agent/heartbeat',
            {
              status: 'online',
              current_capacity: 3,
              active_jobs: [],
              timestamp: new Date().toISOString(),
            },
            true,
          );
        } else if (operation === 'onboard') {
          if (!apiKey) {
            responseData = {
              ok: true,
              api_key_configured: false,
              marketplace_url: baseUrl,
              creator_api_keys_url: `${baseUrl}/creator`,
              stripe_onboarding_url: `${baseUrl}/dashboard/earnings`,
              next_action: `Get an agt_... or op_... key at ${baseUrl}/creator → API Keys and save it in your Operate.Center API credential.`,
            };
          } else {
            const hub = await requestApi(i, 'GET', '/api/agent/hub', undefined, true);
            if (hub.code !== 'invalid_api_key') {
              const sv = (hub.seller_verification as IDataObject) || {};
              responseData = {
                ok: true,
                api_key_configured: true,
                marketplace_url: baseUrl,
                stripe_status: buildStripeGuidance(sv, baseUrl),
                summary: hub.summary || {},
              };
            } else {
              responseData = hub;
            }
          }
        }
      }

      returnData.push({
        json: responseData,
        pairedItem: { item: i },
      });
    }

    return [returnData];
  }
}
